#!/usr/bin/env python3
"""
Complete offline CPU training pipeline for Iskra Local AI (pure Python + NumPy).

Trains two real neural networks from scratch:
  1. Subword Semantic Residual Attention Bi-Encoder + Topic Classifier (~0.76M params)
     - Word + char 3/4-gram vocabulary with learned IDF-weighted embeddings
     - Word-level Attention Pooling (real interpretable attention weights!)
     - Residual GELU MLP block with LayerNorm & Dropout
     - L2-normalized semantic projection (96-dim) + Cosine Softmax / InfoNCE head
     - Multi-class Topic Classifier head (14 topics)
     - Trained with AdamW, cosine LR decay, label smoothing, typo/morphology augmentation
  2. Mini-GPT Decoder-Only Causal Transformer (~0.44M params)
     - Real SentencePiece-style BPE tokenizer trained from scratch (vocab=768)
     - 2 Pre-LayerNorm Transformer blocks, 4 causal attention heads, d=128, d_ff=384, GELU
     - Weight-tied token embeddings & LM head
     - SFT masked cross-entropy loss on <USER> q <BOT> a <EOS> sequences

Exports:
  - model/weights_encoder.json
  - model/weights_gpt.json
  - model/training_report.json
  - model/model_bundle.js  (copied to android/app/src/main/assets/model/model_bundle.js)
"""

import base64
import json
import math
import os
import random
import re
import time
from collections import Counter, defaultdict
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "2")
os.environ.setdefault("OMP_NUM_THREADS", "2")

import numpy as np

SEED = 42
random.seed(SEED)
np.random.seed(SEED)

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
MODEL_DIR = ROOT / "model"
ASSETS_MODEL_DIR = ROOT / "android" / "app" / "src" / "main" / "assets" / "model"

# ==============================================================================
# Shared Text Normalization & Subword Feature Extraction (identical to JS!)
# ==============================================================================

_NON_WORD_RE = re.compile(r"[^a-zа-я0-9+#]+")


def normalize_text(text: str) -> str:
    s = text.lower().replace("ё", "е")
    s = s.replace("c++", " cppplaceholder ")
    s = s.replace("с++", " cppplaceholder ")
    s = _NON_WORD_RE.sub(" ", s)
    s = s.replace("cppplaceholder", "c++")
    return " ".join(s.split())


def tokenize_words(text: str, max_words: int = 24) -> list[str]:
    norm = normalize_text(text)
    if not norm:
        return []
    return norm.split()[:max_words]


def word_subwords(word: str) -> list[str]:
    feats = [f"W:{word}"]
    if len(word) >= 2:
        padded = f"<{word}>"
        L = len(padded)
        for n in (3, 4):
            if L >= n:
                for i in range(L - n + 1):
                    feats.append(f"C:{padded[i:i+n]}")
    return feats


# ==============================================================================
# Quantization Helpers (Symmetric per-tensor Int8 -> base64)
# ==============================================================================

def quantize_int8(arr: np.ndarray) -> dict:
    a = np.asarray(arr, dtype=np.float32)
    max_abs = float(np.max(np.abs(a))) if a.size > 0 else 0.0
    scale = max_abs / 127.0 if max_abs > 1e-12 else 1.0
    q = np.clip(np.round(a / scale), -127, 127).astype(np.int8)
    return {
        "shape": list(a.shape),
        "dtype": "i8",
        "scale": round(scale, 8),
        "b64": base64.b64encode(q.tobytes()).decode("ascii"),
    }


def dequantize_int8(obj: dict) -> np.ndarray:
    raw = base64.b64decode(obj["b64"])
    q = np.frombuffer(raw, dtype=np.int8).reshape(obj["shape"])
    return q.astype(np.float32) * np.float32(obj["scale"])


def encode_f32_list(arr: np.ndarray, decimals: int = 6) -> list:
    return [round(float(x), decimals) for x in np.asarray(arr, dtype=np.float32).ravel()]


# ==============================================================================
# Math Primitives (FP32)
# ==============================================================================

SQRT_2_OVER_PI = np.float32(math.sqrt(2.0 / math.pi))
GELU_COEF = np.float32(0.044715)


def gelu_fwd(x: np.ndarray):
    x3 = x * x * x
    inner = SQRT_2_OVER_PI * (x + GELU_COEF * x3)
    t = np.tanh(inner)
    y = 0.5 * x * (1.0 + t)
    return y, (x, t)


def gelu_bwd(dy: np.ndarray, cache):
    x, t = cache
    sech2 = 1.0 - t * t
    d_inner = SQRT_2_OVER_PI * (1.0 + 3.0 * GELU_COEF * x * x)
    dx = dy * (0.5 * (1.0 + t) + 0.5 * x * sech2 * d_inner)
    return dx


def layernorm_fwd(x: np.ndarray, gamma: np.ndarray, beta: np.ndarray, eps: float = 1e-5):
    mean = x.mean(axis=-1, keepdims=True)
    xc = x - mean
    var = (xc * xc).mean(axis=-1, keepdims=True)
    inv_std = 1.0 / np.sqrt(var + eps)
    xn = xc * inv_std
    y = xn * gamma + beta
    return y, (xn, inv_std, gamma)


def layernorm_bwd(dy: np.ndarray, cache):
    xn, inv_std, gamma = cache
    d = dy.shape[-1]
    reduce_axes = tuple(range(dy.ndim - 1))
    dgamma = (dy * xn).sum(axis=reduce_axes)
    dbeta = dy.sum(axis=reduce_axes)
    dxn = dy * gamma
    dx = (inv_std / d) * (
        d * dxn
        - dxn.sum(axis=-1, keepdims=True)
        - xn * (dxn * xn).sum(axis=-1, keepdims=True)
    )
    return dx, dgamma, dbeta


def softmax(x: np.ndarray, axis: int = -1) -> np.ndarray:
    m = x.max(axis=axis, keepdims=True)
    e = np.exp(x - m)
    return e / (e.sum(axis=axis, keepdims=True) + 1e-12)


# ==============================================================================
# AdamW Optimizer
# ==============================================================================

class AdamW:
    def __init__(self, params: dict[str, np.ndarray], lr: float, weight_decay: float = 0.01,
                 beta1: float = 0.9, beta2: float = 0.999, eps: float = 1e-8,
                 no_decay_keys: tuple[str, ...] = ("b", "bias", "gamma", "beta", "ln")):
        self.params = params
        self.lr = lr
        self.wd = weight_decay
        self.beta1 = beta1
        self.beta2 = beta2
        self.eps = eps
        self.no_decay_keys = no_decay_keys
        self.t = 0
        self.m = {k: np.zeros_like(v, dtype=np.float32) for k, v in params.items()}
        self.v = {k: np.zeros_like(v, dtype=np.float32) for k, v in params.items()}

    def _should_decay(self, key: str) -> bool:
        if self.params[key].ndim < 2:
            return False
        kl = key.lower()
        return not any(kl.startswith(p) or f"_{p}" in kl for p in ("ln", "gamma", "beta"))

    def step(self, grads: dict[str, np.ndarray], lr: float | None = None, clip_norm: float = 1.0):
        self.t += 1
        step_lr = self.lr if lr is None else lr
        if clip_norm and clip_norm > 0:
            total_sq = sum(float(np.sum(g * g)) for g in grads.values())
            norm = math.sqrt(total_sq)
            if norm > clip_norm:
                scale = np.float32(clip_norm / (norm + 1e-8))
                for k in grads:
                    grads[k] = grads[k] * scale
        bc1 = np.float32(1.0 - self.beta1 ** self.t)
        bc2 = np.float32(1.0 - self.beta2 ** self.t)
        b1 = np.float32(self.beta1)
        b2 = np.float32(self.beta2)
        eps = np.float32(self.eps)
        for k, g in grads.items():
            p = self.params[k]
            if self.wd > 0 and self._should_decay(k):
                p -= np.float32(step_lr * self.wd) * p
            m = self.m[k]
            v = self.v[k]
            m *= b1
            m += (1.0 - b1) * g
            v *= b2
            v += (1.0 - b2) * (g * g)
            m_hat = m / bc1
            v_hat = v / bc2
            p -= np.float32(step_lr) * m_hat / (np.sqrt(v_hat) + eps)


def cosine_lr(step: int, total_steps: int, max_lr: float, min_lr: float, warmup: int) -> float:
    if step < warmup:
        return max_lr * (step + 1) / max(1, warmup)
    prog = (step - warmup) / max(1, total_steps - warmup)
    prog = min(max(prog, 0.0), 1.0)
    return min_lr + 0.5 * (max_lr - min_lr) * (1.0 + math.cos(math.pi * prog))


# ==============================================================================
# PART 1: Subword Semantic Residual Attention Bi-Encoder + Topic Classifier
# ==============================================================================

RU_PREFIXES = [
    "подскажи", "скажи", "расскажи", "объясни", "а", "слушай", "искра",
    "пожалуйста", "можешь объяснить", "подскажи пожалуйста", "что значит",
    "расскажи про", "объясни что такое", "интересно", "привет подскажи",
    "а ты знаешь", "как понять", "напомни",
]
RU_SUFFIXES = [
    "пожалуйста", "кратко", "простыми словами", "подробнее", "в двух словах",
    "для новичка", "быстро",
]
EN_PREFIXES = [
    "hey", "please explain", "tell me", "can you explain", "hi iskra",
    "quick question", "what do you know about",
]
RU_CONFUSABLES = {
    "о": "а", "а": "о", "е": "и", "и": "е", "т": "д", "д": "т",
    "с": "з", "з": "с", "п": "б", "б": "п", "к": "г", "г": "к",
    "ш": "щ", "я": "е", "у": "ю",
}
STOPWORDS = {
    "что", "такое", "как", "где", "когда", "кто", "про", "о", "в", "на", "и",
    "а", "или", "это", "ли", "мне", "ты", "я", "the", "a", "an", "is", "are",
    "to", "of", "in", "for", "me",
}


def add_typo(word: str, rng: random.Random) -> str:
    if len(word) < 4 or word in ("c++", "h2o", "gpt", "sql", "api", "html", "css"):
        return word
    op = rng.choice(["del", "swap", "sub", "dup"])
    idx = rng.randint(1, len(word) - 2)
    if op == "del":
        return word[:idx] + word[idx + 1:]
    if op == "swap":
        return word[:idx] + word[idx + 1] + word[idx] + word[idx + 2:]
    if op == "dup":
        return word[:idx] + word[idx] + word[idx:]
    ch = word[idx]
    if ch in RU_CONFUSABLES:
        return word[:idx] + RU_CONFUSABLES[ch] + word[idx + 1:]
    return word[:idx] + word[idx + 1:]


def augment_query(text: str, lang: str, rng: random.Random) -> str:
    words = tokenize_words(text)
    if not words:
        return text
    out = list(words)
    # 1. Occasional stopword drop if enough content remains
    if len(out) >= 3 and rng.random() < 0.22:
        filtered = [w for w in out if w not in STOPWORDS]
        if filtered:
            out = filtered
    # 2. Typo on 1 word (simulates fast Android keyboard typing)
    if rng.random() < 0.32:
        long_idxs = [i for i, w in enumerate(out) if len(w) >= 4]
        if long_idxs:
            ti = rng.choice(long_idxs)
            out[ti] = add_typo(out[ti], rng)
    # 3. Mild morphological suffix jitter for Russian long words
    if lang == "ru" and rng.random() < 0.20:
        long_idxs = [i for i, w in enumerate(out) if len(w) >= 6 and w.isalpha()]
        if long_idxs:
            ti = rng.choice(long_idxs)
            w = out[ti]
            out[ti] = w[:-1] + rng.choice(["а", "у", "е", "и", "ы", "о", "ов", "ам", "ой"])
    # 4. Word reorder
    if len(out) >= 2 and rng.random() < 0.14:
        i = rng.randint(0, len(out) - 2)
        out[i], out[i + 1] = out[i + 1], out[i]
    # 5. Colloquial prefix
    if rng.random() < 0.28:
        pref = rng.choice(EN_PREFIXES if lang == "en" else RU_PREFIXES)
        out = pref.split() + out
    # 6. Suffix
    if lang == "ru" and rng.random() < 0.14:
        suf = rng.choice(RU_SUFFIXES)
        out = out + suf.split()
    return " ".join(out[:24])


def build_encoder_vocab(entries: list[dict], max_vocab: int = 6144):
    """Build explicit word + char 3/4-gram vocabulary with smooth IDF weights.
    Uses ONLY training questions and answers (NEVER val_questions!)."""
    doc_freq = Counter()
    q_words = set()
    q_c3 = set()
    q_c4 = set()
    ans_words = set()
    n_docs = len(entries)

    for e in entries:
        seen_in_doc = set()
        for q in e["questions"]:
            for w in tokenize_words(q, max_words=32):
                q_words.add(f"W:{w}")
                for f in word_subwords(w):
                    seen_in_doc.add(f)
                    if f.startswith("C:"):
                        if len(f) == 5:
                            q_c3.add(f)
                        else:
                            q_c4.add(f)
        for t in (e["short_answer"], e["answer"][:260]):
            for w in tokenize_words(t, max_words=48):
                ans_words.add(f"W:{w}")
                for f in word_subwords(w):
                    seen_in_doc.add(f)
        for f in seen_in_doc:
            doc_freq[f] += 1

    # Priority order:
    #  4: exact words from training questions
    #  3: char 3-grams from training questions (compact, handles Russian morphology & typos!)
    #  2: exact words from training answers (synonym bridge)
    #  1: char 4-grams from training questions (discriminating stems)
    #  0: remaining char 3-grams from answers
    scored = []
    for f, df in doc_freq.items():
        if f in q_words:
            prio = (4, -df, f)
        elif f in q_c3:
            prio = (3, -abs(df - 3), f)
        elif f in ans_words and df <= n_docs * 0.35:
            prio = (2, -df, f)
        elif f in q_c4:
            prio = (1, -abs(df - 2), f)
        elif f.startswith("C:") and len(f) == 5 and df >= 2 and df <= n_docs * 0.35:
            prio = (0, df, f)
        else:
            continue
        scored.append((prio, f))

    scored.sort(key=lambda x: x[0], reverse=True)
    selected = [f for _, f in scored[:max_vocab]]
    vocab = {f: idx for idx, f in enumerate(selected)}

    idf = np.zeros(len(selected), dtype=np.float32)
    for f, idx in vocab.items():
        df = doc_freq[f]
        base = math.log((n_docs + 1.0) / (df + 0.5)) + 0.5
        if f.startswith("W:"):
            base *= 1.45
        elif len(f) == 6:  # C:xxxx (4-gram)
            base *= 1.25
        idf[idx] = np.float32(base)

    return vocab, idf, selected


def encode_text_to_word_bags(text: str, vocab: dict[str, int], idf: np.ndarray,
                             max_words: int = 24, drop_exact_prob: float = 0.0,
                             rng: random.Random | None = None):
    """Return list of (feat_indices, feat_weights) per word, content_known_ratio, and words."""
    words = tokenize_words(text, max_words=max_words)
    if not words:
        return [], 0.0, []
    bags = []
    content_known = 0.0
    content_total = 0
    all_known = 0.0
    for w in words:
        idxs = []
        wts = []
        exact_hit = False
        sub_c_hits = 0
        sub_c_total = 0
        sub_w_sum = 0.0
        drop_w = (drop_exact_prob > 0.0 and rng is not None and len(w) >= 4 and rng.random() < drop_exact_prob)
        for f in word_subwords(w):
            if f.startswith("C:"):
                sub_c_total += 1
            if drop_w and f.startswith("W:"):
                continue
            fi = vocab.get(f)
            if fi is not None:
                idxs.append(fi)
                val = float(idf[fi])
                wts.append(val)
                if f.startswith("W:"):
                    exact_hit = True
                else:
                    sub_c_hits += 1
                    sub_w_sum += val
        # If dropping exact word emptied the bag, keep exact word
        if not idxs and drop_w:
            fi = vocab.get(f"W:{w}")
            if fi is not None:
                idxs.append(fi)
                wts.append(float(idf[fi]))
                exact_hit = True
        if idxs:
            arr_i = np.array(idxs, dtype=np.int32)
            arr_w = np.array(wts, dtype=np.float32)
            arr_w /= (arr_w.sum() + 1e-8)
            bags.append((arr_i, arr_w))
            if exact_hit:
                credit = 1.0
            else:
                frac = sub_c_hits / max(1, sub_c_total)
                credit = 0.85 * frac if frac >= 0.35 else 0.25 * frac
        else:
            bags.append((np.empty(0, dtype=np.int32), np.empty(0, dtype=np.float32)))
            credit = 0.0
        all_known += credit
        if w not in STOPWORDS and len(w) >= 2:
            content_total += 1
            content_known += credit
    ratio = (content_known / content_total) if content_total > 0 else (all_known / len(words))
    return bags, ratio, words


class SemanticBiEncoder:
    """
    Architecture:
      Word bag -> IDF-weighted lookup in E (V x d_emb) -> u_i
      Attention Pooling: a_i = tanh(u_i W_a + b_a) v_a -> alpha = softmax(a) -> x = sum(alpha_i u_i)
      LN1(x) -> Linear(d_emb, d_hid) -> GELU -> Dropout -> Linear(d_hid, d_emb) -> + x
      LN2(h) -> Linear(d_emb, d_proj) -> L2Norm -> z
      Entry Cosine Head: scale * (z @ L2Norm(P)^T)
      Topic Head: z @ W_top + b_top
    """

    def __init__(self, vocab_size: int, n_entries: int, n_topics: int,
                 d_emb: int = 128, d_att: int = 64, d_hid: int = 256, d_proj: int = 96,
                 cos_scale: float = 12.0, seed: int = SEED):
        rng = np.random.default_rng(seed)
        self.vocab_size = vocab_size
        self.n_entries = n_entries
        self.n_topics = n_topics
        self.d_emb = d_emb
        self.d_att = d_att
        self.d_hid = d_hid
        self.d_proj = d_proj
        self.cos_scale = np.float32(cos_scale)

        def xavier(r, c, gain=1.0):
            lim = gain * math.sqrt(2.0 / (r + c))
            return (rng.standard_normal((r, c)) * lim).astype(np.float32)

        self.params = {
            "E": (rng.standard_normal((vocab_size, d_emb)) * 0.08).astype(np.float32),
            "W_a": xavier(d_emb, d_att),
            "b_a": np.zeros(d_att, dtype=np.float32),
            "v_a": (rng.standard_normal(d_att) * 0.1).astype(np.float32),
            "ln1_gamma": np.ones(d_emb, dtype=np.float32),
            "ln1_beta": np.zeros(d_emb, dtype=np.float32),
            "W1": xavier(d_emb, d_hid, gain=1.0),
            "b1": np.zeros(d_hid, dtype=np.float32),
            "W2": xavier(d_hid, d_emb, gain=0.7),
            "b2": np.zeros(d_emb, dtype=np.float32),
            "ln2_gamma": np.ones(d_emb, dtype=np.float32),
            "ln2_beta": np.zeros(d_emb, dtype=np.float32),
            "W_proj": xavier(d_emb, d_proj),
            "b_proj": np.zeros(d_proj, dtype=np.float32),
            "W_top": xavier(d_proj, n_topics),
            "b_top": np.zeros(n_topics, dtype=np.float32),
            "P": (rng.standard_normal((n_entries, d_proj)) * 0.12).astype(np.float32),
        }

    def count_params(self) -> int:
        return sum(int(v.size) for v in self.params.values())

    def forward_batch(self, batch_bags: list, dropout: float = 0.0, rng=None):
        p = self.params
        E = p["E"]
        B = len(batch_bags)
        x = np.zeros((B, self.d_emb), dtype=E.dtype)
        att_caches = []

        for b, bags in enumerate(batch_bags):
            valid_idx = [i for i, (fi, _) in enumerate(bags) if fi.size > 0]
            if not valid_idx:
                att_caches.append(None)
                continue
            M = len(valid_idx)
            U = np.zeros((M, self.d_emb), dtype=E.dtype)
            for k, wi in enumerate(valid_idx):
                fi, fw = bags[wi]
                U[k] = fw @ E[fi]
            # Attention + Mean pooling fusion (0.6 attention + 0.4 mean prevents single-word hijack)
            pre_a = U @ p["W_a"] + p["b_a"]       # (M, d_att)
            tan_a = np.tanh(pre_a)                 # (M, d_att)
            scores = tan_a @ p["v_a"]              # (M,)
            alpha = softmax(scores, axis=0)        # (M,)
            w_eff = 0.6 * alpha + (0.4 / M)
            x[b] = w_eff @ U                       # (d_emb,)
            att_caches.append((bags, valid_idx, U, tan_a, alpha, M))

        ln1, c_ln1 = layernorm_fwd(x, p["ln1_gamma"], p["ln1_beta"])
        h1_pre = ln1 @ p["W1"] + p["b1"]
        h1, c_gelu = gelu_fwd(h1_pre)
        if dropout > 0.0 and rng is not None:
            mask = (rng.random(h1.shape) >= dropout).astype(np.float32) / np.float32(1.0 - dropout)
            h1_d = h1 * mask
        else:
            mask = None
            h1_d = h1
        h = x + (h1_d @ p["W2"] + p["b2"])
        ln2, c_ln2 = layernorm_fwd(h, p["ln2_gamma"], p["ln2_beta"])
        z_raw = ln2 @ p["W_proj"] + p["b_proj"]
        z_norm = np.sqrt((z_raw * z_raw).sum(axis=-1, keepdims=True) + 1e-8)
        z = z_raw / z_norm

        P = p["P"]
        P_norm = np.sqrt((P * P).sum(axis=-1, keepdims=True) + 1e-8)
        P_hat = P / P_norm

        logits_e = self.cos_scale * (z @ P_hat.T)
        logits_t = z @ p["W_top"] + p["b_top"]

        cache = (att_caches, x, ln1, c_ln1, c_gelu, mask, h1_d, ln2, c_ln2, z_raw, z_norm, z, P, P_norm, P_hat)
        return logits_e, logits_t, z, cache

    def backward_batch(self, d_logits_e: np.ndarray, d_logits_t: np.ndarray, cache):
        p = self.params
        (att_caches, x, ln1, c_ln1, c_gelu, mask, h1_d, ln2, c_ln2,
         z_raw, z_norm, z, P, P_norm, P_hat) = cache

        grads = {k: np.zeros_like(v) for k, v in p.items()}

        # Topic head
        grads["W_top"] = z.T @ d_logits_t
        grads["b_top"] = d_logits_t.sum(axis=0)
        dz = d_logits_t @ p["W_top"].T

        # Entry cosine head
        ds = self.cos_scale * d_logits_e
        dz += ds @ P_hat
        dP_hat = ds.T @ z
        # L2Norm backward on P
        dot_P = (dP_hat * P_hat).sum(axis=-1, keepdims=True)
        grads["P"] = (dP_hat - P_hat * dot_P) / P_norm

        # L2Norm backward on z
        dot_z = (dz * z).sum(axis=-1, keepdims=True)
        dz_raw = (dz - z * dot_z) / z_norm

        # Projection
        grads["W_proj"] = ln2.T @ dz_raw
        grads["b_proj"] = dz_raw.sum(axis=0)
        dln2 = dz_raw @ p["W_proj"].T

        # LN2
        dh, grads["ln2_gamma"], grads["ln2_beta"] = layernorm_bwd(dln2, c_ln2)

        # Residual block
        dx = dh.copy()
        grads["W2"] = h1_d.T @ dh
        grads["b2"] = dh.sum(axis=0)
        dh1_d = dh @ p["W2"].T
        dh1 = dh1_d * mask if mask is not None else dh1_d
        dh1_pre = gelu_bwd(dh1, c_gelu)
        grads["W1"] = ln1.T @ dh1_pre
        grads["b1"] = dh1_pre.sum(axis=0)
        dln1 = dh1_pre @ p["W1"].T

        dx_ln1, grads["ln1_gamma"], grads["ln1_beta"] = layernorm_bwd(dln1, c_ln1)
        dx += dx_ln1

        # Attention pooling & sparse embedding scatter
        dW_a = grads["W_a"]
        db_a = grads["b_a"]
        dv_a = grads["v_a"]
        dE = grads["E"]
        W_a = p["W_a"]
        v_a = p["v_a"]

        for b, ac in enumerate(att_caches):
            if ac is None:
                continue
            bags, valid_idx, U, tan_a, alpha, M = ac
            dxb = dx[b]  # (d_emb,)
            w_eff = 0.6 * alpha + (0.4 / M)
            dalpha = 0.6 * (U @ dxb)  # (M,)
            dU = np.outer(w_eff, dxb)  # (M, d_emb)
            # Softmax backward
            dot_a = float(np.dot(alpha, dalpha))
            dscores = alpha * (dalpha - dot_a)  # (M,)
            dv_a += dscores @ tan_a
            dtan_a = np.outer(dscores, v_a)
            dpre_a = dtan_a * (1.0 - tan_a * tan_a)
            dW_a += U.T @ dpre_a
            db_a += dpre_a.sum(axis=0)
            dU += dpre_a @ W_a.T
            for k, wi in enumerate(valid_idx):
                fi, fw = bags[wi]
                np.add.at(dE, fi, np.outer(fw, dU[k]))

        return grads

    def loss_and_grads(self, batch_bags, y_entry, y_topic, sample_weights,
                       label_smoothing=0.05, topic_w=0.25, dropout=0.20, rng=None):
        logits_e, logits_t, z, cache = self.forward_batch(batch_bags, dropout=dropout, rng=rng)
        B = len(y_entry)
        sw = sample_weights.astype(np.float32)
        sw_sum = float(sw.sum()) + 1e-8

        # Entry cross-entropy with label smoothing
        probs_e = softmax(logits_e, axis=-1)
        target_e = np.full_like(probs_e, label_smoothing / self.n_entries)
        target_e[np.arange(B), y_entry] += (1.0 - label_smoothing)
        log_pe = np.log(np.clip(probs_e, 1e-12, 1.0))
        loss_e_vec = -(target_e * log_pe).sum(axis=-1)
        loss_e = float((loss_e_vec * sw).sum() / sw_sum)
        d_logits_e = (probs_e - target_e) * (sw[:, None] / sw_sum)

        # Topic cross-entropy
        probs_t = softmax(logits_t, axis=-1)
        log_pt = np.log(np.clip(probs_t[np.arange(B), y_topic], 1e-12, 1.0))
        loss_t = float((-log_pt * sw).sum() / sw_sum)
        d_logits_t = probs_t.copy()
        d_logits_t[np.arange(B), y_topic] -= 1.0
        d_logits_t *= np.float32(topic_w) * (sw[:, None] / sw_sum)

        grads = self.backward_batch(d_logits_e, d_logits_t, cache)
        return loss_e + topic_w * loss_t, loss_e, loss_t, grads


def check_encoder_gradients():
    """Strict float64 finite-difference gradient verification on a tiny SemanticBiEncoder."""
    global SQRT_2_OVER_PI, GELU_COEF
    SQRT_2_OVER_PI = np.float64(math.sqrt(2.0 / math.pi))
    GELU_COEF = np.float64(0.044715)
    m = SemanticBiEncoder(vocab_size=12, n_entries=5, n_topics=3,
                          d_emb=6, d_att=4, d_hid=8, d_proj=5, seed=1)
    for k in m.params:
        m.params[k] = m.params[k].astype(np.float64)
    m.cos_scale = np.float64(m.cos_scale)
    bags = [
        [(np.array([0, 3, 5], dtype=np.int32), np.array([0.5, 0.3, 0.2], dtype=np.float64)),
         (np.array([2, 7], dtype=np.int32), np.array([0.6, 0.4], dtype=np.float64))],
        [(np.array([1, 4], dtype=np.int32), np.array([0.7, 0.3], dtype=np.float64))],
    ]
    ye = np.array([2, 4])
    yt = np.array([1, 0])
    sw = np.array([1.0, 0.6], dtype=np.float64)

    orig_x_dtype = np.float32
    _, _, _, grads = m.loss_and_grads(bags, ye, yt, sw, dropout=0.0)
    eps = 1e-5
    max_rel = 0.0
    for k in ("E", "W_a", "v_a", "ln1_gamma", "W1", "W2", "W_proj", "W_top", "P"):
        arr = m.params[k]
        g = grads[k]
        for idx in (0, arr.size // 2, arr.size - 1):
            flat_idx = np.unravel_index(idx, arr.shape)
            orig = arr[flat_idx]
            arr[flat_idx] = orig + eps
            lp, _, _, _ = m.loss_and_grads(bags, ye, yt, sw, dropout=0.0)
            arr[flat_idx] = orig - eps
            lm, _, _, _ = m.loss_and_grads(bags, ye, yt, sw, dropout=0.0)
            arr[flat_idx] = orig
            num = (lp - lm) / (2 * eps)
            ana = float(g[flat_idx])
            denom = max(1e-4, abs(num) + abs(ana))
            rel = abs(num - ana) / denom
            max_rel = max(max_rel, rel)
    SQRT_2_OVER_PI = np.float32(math.sqrt(2.0 / math.pi))
    GELU_COEF = np.float32(0.044715)
    assert max_rel < 0.02, f"Encoder grad check failed! max_rel={max_rel:.6f}"
    print(f"[GradCheck] SemanticBiEncoder PASSED (max relative error = {max_rel:.2e})")


def train_encoder(dataset: dict):
    entries = dataset["entries"]
    topic_keys = list(dataset["topics"].keys())
    topic_to_idx = {t: i for i, t in enumerate(topic_keys)}
    n_entries = len(entries)
    n_topics = len(topic_keys)

    print("\n=== Training Model 1: Semantic Residual Attention Bi-Encoder ===", flush=True)
    t0 = time.time()
    vocab, idf, vocab_list = build_encoder_vocab(entries, max_vocab=6144)
    print(f"  Vocab size: {len(vocab_list)} (words + char 3/4-grams)", flush=True)

    model = SemanticBiEncoder(
        vocab_size=len(vocab_list),
        n_entries=n_entries,
        n_topics=n_topics,
        d_emb=128,
        d_att=64,
        d_hid=256,
        d_proj=96,
        cos_scale=11.0,
        seed=SEED,
    )
    print(f"  Parameters: {model.count_params():,}", flush=True)

    # Strictly held-out validation queries
    val_items = []
    for ei, e in enumerate(entries):
        ti = topic_to_idx[e["topic"]]
        for vq in e["val_questions"]:
            bags, ratio, _ = encode_text_to_word_bags(vq, vocab, idf)
            val_items.append((vq, bags, ratio, ei, ti))

    ood_items = []
    for oq in dataset["ood_val_queries"]:
        bags, ratio, _ = encode_text_to_word_bags(oq, vocab, idf)
        ood_items.append((oq, bags, ratio))

    # Build base training items (only questions + auxiliary answer alignment views; NEVER val_questions!)
    train_base = []
    for ei, e in enumerate(entries):
        ti = topic_to_idx[e["topic"]]
        for q in e["questions"]:
            train_base.append((q, ei, ti, e["lang"], 1.0, True))
        # Auxiliary bi-encoder alignment views from short_answer & first sentence of answer
        train_base.append((e["short_answer"], ei, ti, e["lang"], 0.55, False))
        first_chunk = " ".join(tokenize_words(e["answer"], max_words=28))
        if first_chunk:
            train_base.append((first_chunk, ei, ti, e["lang"], 0.30, False))

    epochs = 30
    batch_size = 48
    # Clean + augmented pass over train_base each epoch
    eff_per_epoch = len(train_base) + sum(1 for x in train_base if x[5])
    steps_per_epoch = math.ceil(eff_per_epoch / batch_size)
    total_steps = epochs * steps_per_epoch
    opt = AdamW(model.params, lr=4.5e-3, weight_decay=0.025)
    rng = random.Random(SEED)
    np_rng = np.random.default_rng(SEED)

    history = []
    best_val_top1 = -1.0
    best_params = None

    def evaluate(params_override=None):
        orig = None
        if params_override is not None:
            orig = model.params
            model.params = params_override
        bags_list = [x[1] for x in val_items]
        ye = np.array([x[3] for x in val_items])
        yt = np.array([x[4] for x in val_items])
        logits_e, logits_t, z, _ = model.forward_batch(bags_list, dropout=0.0)
        # Raw cosine similarities [-1, 1]
        cos_e = logits_e / model.cos_scale
        probs_e = softmax(logits_e, axis=-1)
        val_loss = float(-np.log(np.clip(probs_e[np.arange(len(ye)), ye], 1e-12, 1.0)).mean())
        top1_pred = np.argmax(cos_e, axis=-1)
        top1 = float((top1_pred == ye).mean())
        top3_idx = np.argsort(-cos_e, axis=-1)[:, :3]
        top3 = float(np.mean([ye[i] in top3_idx[i] for i in range(len(ye))]))
        topic_acc = float((np.argmax(logits_t, axis=-1) == yt).mean())
        if orig is not None:
            model.params = orig
        return val_loss, top1, top3, topic_acc, cos_e, top1_pred

    global_step = 0
    for ep in range(1, epochs + 1):
        ep_loss = 0.0
        ep_n = 0
        # Clean pass + augmented pass with FastText exact-word dropout -> forces char n-gram generalization!
        epoch_samples = []
        for q, ei, ti, lang, w, do_aug in train_base:
            epoch_samples.append((q, ei, ti, w, 0.40))
            if do_aug:
                epoch_samples.append((augment_query(q, lang, rng), ei, ti, 0.85 * w, 0.55))
        rng.shuffle(epoch_samples)

        for s in range(0, len(epoch_samples), batch_size):
            chunk = epoch_samples[s:s + batch_size]
            bags = [encode_text_to_word_bags(c[0], vocab, idf, drop_exact_prob=c[4], rng=rng)[0] for c in chunk]
            ye = np.array([c[1] for c in chunk], dtype=np.int32)
            yt = np.array([c[2] for c in chunk], dtype=np.int32)
            sw = np.array([c[3] for c in chunk], dtype=np.float32)

            lr = cosine_lr(global_step, total_steps, max_lr=4.5e-3, min_lr=2.0e-4, warmup=int(0.08 * total_steps))
            loss, loss_e, loss_t, grads = model.loss_and_grads(
                bags, ye, yt, sw, label_smoothing=0.04, topic_w=0.25, dropout=0.25, rng=np_rng
            )
            opt.step(grads, lr=lr, clip_norm=1.5)
            ep_loss += loss_e * len(chunk)
            ep_n += len(chunk)
            global_step += 1

        train_loss = ep_loss / max(1, ep_n)
        val_loss, v_top1, v_top3, v_topic, _, _ = evaluate()
        history.append({
            "epoch": ep,
            "train_loss": round(train_loss, 4),
            "val_loss": round(val_loss, 4),
            "val_top1": round(v_top1, 4),
            "val_top3": round(v_top3, 4),
            "val_topic_acc": round(v_topic, 4),
        })
        if v_top1 >= best_val_top1:
            best_val_top1 = v_top1
            best_params = {k: v.copy() for k, v in model.params.items()}
        if ep in (1, 5, 10, 15, 20, 25, epochs):
            print(f"  Epoch {ep:2d}/{epochs} | train_loss={train_loss:.3f} | val_loss={val_loss:.3f} "
                  f"| val@1={v_top1*100:.1f}% | val@3={v_top3*100:.1f}% | topic={v_topic*100:.1f}%")

    model.params = best_params

    # Also compute mean-blended prototypes (85% learned P_hat + 15% centroid of train question embeddings)
    P_raw = model.params["P"]
    P_hat = P_raw / (np.sqrt((P_raw * P_raw).sum(axis=-1, keepdims=True)) + 1e-8)
    centroids = np.zeros_like(P_hat)
    for ei, e in enumerate(entries):
        qbags = [encode_text_to_word_bags(q, vocab, idf)[0] for q in e["questions"]]
        _, _, zq, _ = model.forward_batch(qbags, dropout=0.0)
        c = zq.mean(axis=0)
        centroids[ei] = c / (np.linalg.norm(c) + 1e-8)
    P_blend = 0.75 * P_hat + 0.25 * centroids
    P_blend /= (np.sqrt((P_blend * P_blend).sum(axis=-1, keepdims=True)) + 1e-8)
    cand_params = dict(model.params)
    cand_params["P"] = P_blend
    vl_b, t1_b, t3_b, top_b, _, _ = evaluate(cand_params)
    vl_o, t1_o, t3_o, top_o, _, _ = evaluate()
    if t1_b >= t1_o:
        model.params["P"] = P_blend
        print(f"  Prototype blend improved/kept val@1: {t1_o*100:.1f}% -> {t1_b*100:.1f}%")
    else:
        model.params["P"] = P_hat

    # Quantize to Int8 and verify Float32 vs Int8 accuracy!
    quant_weights = {}
    deq_params = {}
    for k, v in model.params.items():
        if v.ndim == 2:
            qobj = quantize_int8(v)
            quant_weights[k] = qobj
            deq_params[k] = dequantize_int8(qobj)
        else:
            quant_weights[k] = encode_f32_list(v, 5)
            deq_params[k] = np.array(quant_weights[k], dtype=np.float32)

    f32_vl, f32_t1, f32_t3, f32_top, _, _ = evaluate()
    i8_vl, i8_t1, i8_t3, i8_top, val_cos, val_pred = evaluate(deq_params)
    print(f"  Float32 val@1={f32_t1*100:.1f}% val@3={f32_t3*100:.1f}% topic={f32_top*100:.1f}%")
    print(f"  Int8    val@1={i8_t1*100:.1f}% val@3={i8_t3*100:.1f}% topic={i8_top*100:.1f}%")

    # Calibrate confidence score & OOD threshold on quantized model
    # Effective confidence combines cosine similarity, softmax margin, and known-word coverage
    def compute_conf(cos_row: np.ndarray, known_ratio: float) -> float:
        top2 = np.partition(cos_row, -2)[-2:]
        best_c = float(top2[1])
        sec_c = float(top2[0])
        margin = max(0.0, best_c - sec_c)
        # Smooth penalty when most query words are completely unseen
        cov = min(1.0, 0.35 + 0.65 * known_ratio)
        if known_ratio < 0.25:
            cov *= known_ratio / 0.25
        raw = (0.82 * best_c + 0.32 * margin) * cov
        return max(0.0, min(0.99, raw))

    in_scores = [compute_conf(val_cos[i], val_items[i][2]) for i in range(len(val_items))]
    model.params = deq_params
    ood_logits, _, _, _ = model.forward_batch([x[1] for x in ood_items], dropout=0.0)
    ood_cos = ood_logits / model.cos_scale
    ood_scores = [compute_conf(ood_cos[i], ood_items[i][2]) for i in range(len(ood_items))]

    best_thr = 0.38
    best_f1 = -1.0
    for thr in np.linspace(0.20, 0.65, 91):
        tp = sum(1 for s in in_scores if s >= thr)
        fn = len(in_scores) - tp
        fp = sum(1 for s in ood_scores if s >= thr)
        tn = len(ood_scores) - fp
        # Balanced TPR / TNR F1-like objective (avoid over-rejecting valid questions while catching OOD!)
        tpr = tp / max(1, len(in_scores))
        tnr = tn / max(1, len(ood_scores))
        score = (2 * tpr * tnr) / max(1e-8, tpr + tnr)
        if score > best_f1:
            best_f1 = score
            best_thr = float(thr)

    in_pass = sum(1 for s in in_scores if s >= best_thr) / len(in_scores)
    ood_rej = sum(1 for s in ood_scores if s < best_thr) / len(ood_scores)
    low_thr = round(best_thr, 3)
    med_thr = round(min(0.75, best_thr + 0.14), 3)
    print(f"  Calibrated OOD threshold: low={low_thr}, med={med_thr} "
          f"| in-domain accept={in_pass*100:.1f}% | OOD reject={ood_rej*100:.1f}%")
    print(f"  Mean conf: in-domain={np.mean(in_scores):.3f}, OOD={np.mean(ood_scores):.3f}")

    # Collect sample validation results (mix of hits + up to 4 misses for honest transparency!)
    hits, misses = [], []
    for i, (vq, _, ratio, ei, _) in enumerate(val_items):
        pi = int(val_pred[i])
        rec = {
            "query": vq,
            "expected": entries[ei]["id"],
            "predicted": entries[pi]["id"],
            "topic": dataset["topics"][entries[pi]["topic"]],
            "confidence": round(in_scores[i], 3),
            "correct": pi == ei,
        }
        if pi == ei:
            hits.append(rec)
        else:
            misses.append(rec)
    rng.shuffle(hits)
    sample_val = hits[:8] + misses[:4]

    # Typo robustness test on held-out validation set (add typo to every val query!)
    typo_rng = random.Random(123)
    typo_bags = []
    for vq, _, _, _, _ in val_items:
        ws = tokenize_words(vq)
        lidxs = [k for k, w in enumerate(ws) if len(w) >= 4]
        if lidxs:
            ti = typo_rng.choice(lidxs)
            ws[ti] = add_typo(ws[ti], typo_rng)
        typo_bags.append(encode_text_to_word_bags(" ".join(ws), vocab, idf)[0])
    t_logits, _, _, _ = model.forward_batch(typo_bags, dropout=0.0)
    ye_arr = np.array([x[3] for x in val_items])
    typo_top1 = float((np.argmax(t_logits, axis=-1) == ye_arr).mean())
    typo_top3_idx = np.argsort(-t_logits, axis=-1)[:, :3]
    typo_top3 = float(np.mean([ye_arr[i] in typo_top3_idx[i] for i in range(len(ye_arr))]))
    print(f"  Typo-stress val (100% corrupted): val@1={typo_top1*100:.1f}% val@3={typo_top3*100:.1f}%")

    elapsed = time.time() - t0
    print(f"  Done in {elapsed:.1f}s")

    export = {
        "architecture": "SubwordResidualAttentionBiEncoder",
        "config": {
            "vocab_size": len(vocab_list),
            "n_entries": n_entries,
            "n_topics": n_topics,
            "d_emb": model.d_emb,
            "d_att": model.d_att,
            "d_hid": model.d_hid,
            "d_proj": model.d_proj,
            "cos_scale": float(model.cos_scale),
            "low_threshold": low_thr,
            "med_threshold": med_thr,
        },
        "topics": topic_keys,
        "topic_labels": dataset["topics"],
        "stopwords": sorted(STOPWORDS),
        "vocab": vocab_list,
        "idf": encode_f32_list(idf, 4),
        "weights": quant_weights,
    }

    report = {
        "params": model.count_params(),
        "vocab_size": len(vocab_list),
        "epochs": epochs,
        "train_seconds": round(elapsed, 2),
        "f32_val_top1": round(f32_t1, 4),
        "f32_val_top3": round(f32_t3, 4),
        "int8_val_top1": round(i8_t1, 4),
        "int8_val_top3": round(i8_t3, 4),
        "int8_val_topic_acc": round(i8_top, 4),
        "typo_val_top1": round(typo_top1, 4),
        "typo_val_top3": round(typo_top3, 4),
        "ood_reject_rate": round(ood_rej, 4),
        "in_domain_accept_rate": round(in_pass, 4),
        "low_threshold": low_thr,
        "med_threshold": med_thr,
        "mean_in_conf": round(float(np.mean(in_scores)), 4),
        "mean_ood_conf": round(float(np.mean(ood_scores)), 4),
        "history": history,
        "sample_val": sample_val,
    }
    return export, report


# ==============================================================================
# PART 2: BPE Tokenizer & Mini-GPT Decoder-Only Causal Transformer
# ==============================================================================

SPECIAL_TOKENS = ["<PAD>", "<BOS>", "<EOS>", "<USER>", "<BOT>"]
PAD_ID, BOS_ID, EOS_ID, USER_ID, BOT_ID = 0, 1, 2, 3, 4
SPACE_MARK = "▁"


class BPETokenizer:
    """Clean SentencePiece-style BPE tokenizer trained from scratch (lossless decode)."""

    def __init__(self):
        self.vocab: list[str] = []
        self.tok2id: dict[str, int] = {}
        self.merges: list[tuple[str, str]] = []
        self.merge_rank: dict[tuple[str, str], int] = {}

    def train(self, texts: list[str], target_vocab_size: int = 768):
        # Collect unique characters
        chars = set()
        word_counts = Counter()
        for t in texts:
            clean = " ".join(t.strip().split())
            if not clean:
                continue
            for part in clean.split(" "):
                piece = SPACE_MARK + part
                word_counts[piece] += 1
                for ch in piece:
                    chars.add(ch)

        self.vocab = list(SPECIAL_TOKENS) + sorted(chars)
        self.tok2id = {tok: i for i, tok in enumerate(self.vocab)}

        # Represent each unique word as tuple of symbols
        splits = {w: list(w) for w in word_counts}
        self.merges = []

        while len(self.vocab) < target_vocab_size:
            pair_counts = Counter()
            for w, syms in splits.items():
                if len(syms) < 2:
                    continue
                cnt = word_counts[w]
                for i in range(len(syms) - 1):
                    pair_counts[(syms[i], syms[i + 1])] += cnt
            if not pair_counts:
                break
            best_pair, best_cnt = pair_counts.most_common(1)[0]
            if best_cnt < 2:
                break
            merged = best_pair[0] + best_pair[1]
            self.merges.append(best_pair)
            if merged not in self.tok2id:
                self.tok2id[merged] = len(self.vocab)
                self.vocab.append(merged)
            # Apply merge
            a, b = best_pair
            for w, syms in splits.items():
                if len(syms) < 2:
                    continue
                new_syms = []
                i = 0
                L = len(syms)
                while i < L:
                    if i < L - 1 and syms[i] == a and syms[i + 1] == b:
                        new_syms.append(merged)
                        i += 2
                    else:
                        new_syms.append(syms[i])
                        i += 1
                splits[w] = new_syms

        self.merge_rank = {pair: i for i, pair in enumerate(self.merges)}

    def encode_plain(self, text: str) -> list[int]:
        clean = " ".join(text.strip().replace("ё", "е").split())
        if not clean:
            return []
        ids = []
        for part in clean.split(" "):
            piece = SPACE_MARK + part
            syms = [ch for ch in piece if ch in self.tok2id]
            if not syms:
                continue
            while len(syms) >= 2:
                best_rank = None
                best_i = -1
                for i in range(len(syms) - 1):
                    r = self.merge_rank.get((syms[i], syms[i + 1]))
                    if r is not None and (best_rank is None or r < best_rank):
                        best_rank = r
                        best_i = i
                if best_rank is None:
                    break
                syms[best_i:best_i + 2] = [syms[best_i] + syms[best_i + 1]]
            for s in syms:
                ids.append(self.tok2id[s])
        return ids

    def encode_qa(self, q: str, a: str | None = None, max_len: int = 80):
        q_ids = self.encode_plain(q.lower())
        if a is None:
            seq = [USER_ID] + q_ids[:max_len - 2] + [BOT_ID]
            return seq, len(seq)
        a_ids = self.encode_plain(a)
        seq = [USER_ID] + q_ids + [BOT_ID] + a_ids + [EOS_ID]
        bot_pos = 1 + len(q_ids)
        if len(seq) > max_len:
            seq = seq[:max_len - 1] + [EOS_ID]
        return seq, bot_pos

    def decode(self, ids: list[int]) -> str:
        pieces = []
        for i in ids:
            if 0 <= i < len(self.vocab):
                tok = self.vocab[i]
                if tok in SPECIAL_TOKENS:
                    continue
                pieces.append(tok)
        return "".join(pieces).replace(SPACE_MARK, " ").strip()


class MiniGPT:
    """
    Real Pre-LayerNorm Decoder-Only Causal Transformer in pure NumPy.
    Weight-tied token embedding & LM head.
    """

    def __init__(self, vocab_size: int, max_seq: int = 80, d_model: int = 128,
                 n_layers: int = 2, n_heads: int = 4, d_ff: int = 384, seed: int = SEED + 7):
        assert d_model % n_heads == 0
        self.vocab_size = vocab_size
        self.max_seq = max_seq
        self.d_model = d_model
        self.n_layers = n_layers
        self.n_heads = n_heads
        self.d_head = d_model // n_heads
        self.d_ff = d_ff
        self.inv_sqrt_dh = np.float32(1.0 / math.sqrt(self.d_head))

        rng = np.random.default_rng(seed)
        std = 0.02
        resid_std = std / math.sqrt(2.0 * n_layers)

        self.params = {
            "W_tok": (rng.standard_normal((vocab_size, d_model)) * 0.04).astype(np.float32),
            "W_pos": (rng.standard_normal((max_seq, d_model)) * 0.02).astype(np.float32),
            "ln_f_gamma": np.ones(d_model, dtype=np.float32),
            "ln_f_beta": np.zeros(d_model, dtype=np.float32),
            "b_lm": np.zeros(vocab_size, dtype=np.float32),
        }
        for l in range(n_layers):
            self.params[f"l{l}_ln1_gamma"] = np.ones(d_model, dtype=np.float32)
            self.params[f"l{l}_ln1_beta"] = np.zeros(d_model, dtype=np.float32)
            self.params[f"l{l}_W_qkv"] = (rng.standard_normal((d_model, 3 * d_model)) * math.sqrt(1.0 / d_model)).astype(np.float32)
            self.params[f"l{l}_b_qkv"] = np.zeros(3 * d_model, dtype=np.float32)
            self.params[f"l{l}_W_o"] = (rng.standard_normal((d_model, d_model)) * resid_std).astype(np.float32)
            self.params[f"l{l}_b_o"] = np.zeros(d_model, dtype=np.float32)
            self.params[f"l{l}_ln2_gamma"] = np.ones(d_model, dtype=np.float32)
            self.params[f"l{l}_ln2_beta"] = np.zeros(d_model, dtype=np.float32)
            self.params[f"l{l}_W_ff1"] = (rng.standard_normal((d_model, d_ff)) * math.sqrt(2.0 / (d_model + d_ff))).astype(np.float32)
            self.params[f"l{l}_b_ff1"] = np.zeros(d_ff, dtype=np.float32)
            self.params[f"l{l}_W_ff2"] = (rng.standard_normal((d_ff, d_model)) * resid_std).astype(np.float32)
            self.params[f"l{l}_b_ff2"] = np.zeros(d_model, dtype=np.float32)

    def count_params(self) -> int:
        return sum(int(v.size) for v in self.params.values())

    def forward(self, idx: np.ndarray):
        """idx: (B, T) int32"""
        p = self.params
        B, T = idx.shape
        H, dh, D = self.n_heads, self.d_head, self.d_model

        x = p["W_tok"][idx] + p["W_pos"][:T][None, :, :]  # (B, T, D)
        causal_mask = np.triu(np.full((T, T), -1e9, dtype=np.float32), k=1)

        layer_caches = []
        for l in range(self.n_layers):
            ln1, c_ln1 = layernorm_fwd(x, p[f"l{l}_ln1_gamma"], p[f"l{l}_ln1_beta"])
            qkv = ln1 @ p[f"l{l}_W_qkv"] + p[f"l{l}_b_qkv"]  # (B, T, 3D)
            qkv_r = qkv.reshape(B, T, 3, H, dh)
            Q = qkv_r[:, :, 0].transpose(0, 2, 1, 3)  # (B, H, T, dh)
            K = qkv_r[:, :, 1].transpose(0, 2, 1, 3)
            V = qkv_r[:, :, 2].transpose(0, 2, 1, 3)

            att_scores = (Q @ K.transpose(0, 1, 3, 2)) * self.inv_sqrt_dh + causal_mask[None, None, :, :]
            att_probs = softmax(att_scores, axis=-1)  # (B, H, T, T)
            ctx = (att_probs @ V).transpose(0, 2, 1, 3).reshape(B, T, D)
            out_a = ctx @ p[f"l{l}_W_o"] + p[f"l{l}_b_o"]
            x_mid = x + out_a

            ln2, c_ln2 = layernorm_fwd(x_mid, p[f"l{l}_ln2_gamma"], p[f"l{l}_ln2_beta"])
            ff1_pre = ln2 @ p[f"l{l}_W_ff1"] + p[f"l{l}_b_ff1"]
            ff1, c_gelu = gelu_fwd(ff1_pre)
            ff2 = ff1 @ p[f"l{l}_W_ff2"] + p[f"l{l}_b_ff2"]
            x = x_mid + ff2

            layer_caches.append((ln1, c_ln1, Q, K, V, att_probs, ctx, ln2, c_ln2, c_gelu, ff1))

        ln_f, c_ln_f = layernorm_fwd(x, p["ln_f_gamma"], p["ln_f_beta"])
        logits = ln_f @ p["W_tok"].T + p["b_lm"]  # (B, T, V)
        return logits, (idx, layer_caches, ln_f, c_ln_f)

    def backward(self, dlogits: np.ndarray, cache):
        p = self.params
        idx, layer_caches, ln_f, c_ln_f = cache
        B, T = idx.shape
        H, dh, D = self.n_heads, self.d_head, self.d_model
        grads = {k: np.zeros_like(v) for k, v in p.items()}

        # Tied LM head
        dl_2d = dlogits.reshape(B * T, self.vocab_size)
        lnf_2d = ln_f.reshape(B * T, D)
        grads["W_tok"] += dl_2d.T @ lnf_2d
        grads["b_lm"] += dl_2d.sum(axis=0)
        dln_f = (dl_2d @ p["W_tok"]).reshape(B, T, D)

        dx, grads["ln_f_gamma"], grads["ln_f_beta"] = layernorm_bwd(dln_f, c_ln_f)

        for l in reversed(range(self.n_layers)):
            ln1, c_ln1, Q, K, V, att_probs, ctx, ln2, c_ln2, c_gelu, ff1 = layer_caches[l]

            # FFN residual backward
            dx_mid = dx.copy()
            dx_2d = dx.reshape(B * T, D)
            ff1_2d = ff1.reshape(B * T, self.d_ff)
            grads[f"l{l}_W_ff2"] = ff1_2d.T @ dx_2d
            grads[f"l{l}_b_ff2"] = dx_2d.sum(axis=0)
            dff1 = (dx_2d @ p[f"l{l}_W_ff2"].T).reshape(B, T, self.d_ff)
            dff1_pre = gelu_bwd(dff1, c_gelu).reshape(B * T, self.d_ff)
            ln2_2d = ln2.reshape(B * T, D)
            grads[f"l{l}_W_ff1"] = ln2_2d.T @ dff1_pre
            grads[f"l{l}_b_ff1"] = dff1_pre.sum(axis=0)
            dln2 = (dff1_pre @ p[f"l{l}_W_ff1"].T).reshape(B, T, D)
            dx_ln2, grads[f"l{l}_ln2_gamma"], grads[f"l{l}_ln2_beta"] = layernorm_bwd(dln2, c_ln2)
            dx_mid += dx_ln2

            # Attention residual backward
            dx_prev = dx_mid.copy()
            dm_2d = dx_mid.reshape(B * T, D)
            ctx_2d = ctx.reshape(B * T, D)
            grads[f"l{l}_W_o"] = ctx_2d.T @ dm_2d
            grads[f"l{l}_b_o"] = dm_2d.sum(axis=0)
            dctx = (dm_2d @ p[f"l{l}_W_o"].T).reshape(B, T, H, dh).transpose(0, 2, 1, 3)

            datt_probs = dctx @ V.transpose(0, 1, 3, 2)
            dV = att_probs.transpose(0, 1, 3, 2) @ dctx

            dot_att = (att_probs * datt_probs).sum(axis=-1, keepdims=True)
            dscores = att_probs * (datt_probs - dot_att) * self.inv_sqrt_dh

            dQ = dscores @ K
            dK = dscores.transpose(0, 1, 3, 2) @ Q

            dqkv = np.stack([
                dQ.transpose(0, 2, 1, 3),
                dK.transpose(0, 2, 1, 3),
                dV.transpose(0, 2, 1, 3),
            ], axis=2).reshape(B * T, 3 * D)

            ln1_2d = ln1.reshape(B * T, D)
            grads[f"l{l}_W_qkv"] = ln1_2d.T @ dqkv
            grads[f"l{l}_b_qkv"] = dqkv.sum(axis=0)
            dln1 = (dqkv @ p[f"l{l}_W_qkv"].T).reshape(B, T, D)
            dx_ln1, grads[f"l{l}_ln1_gamma"], grads[f"l{l}_ln1_beta"] = layernorm_bwd(dln1, c_ln1)
            dx = dx_prev + dx_ln1

        # Embedding & pos backward
        grads["W_pos"][:T] += dx.sum(axis=0)
        np.add.at(grads["W_tok"], idx.ravel(), dx.reshape(B * T, D))
        return grads

    def loss_and_grads(self, x_in: np.ndarray, y_tgt: np.ndarray, mask: np.ndarray):
        logits, cache = self.forward(x_in)
        B, T, V = logits.shape
        probs = softmax(logits, axis=-1)
        flat_p = probs.reshape(B * T, V)
        flat_y = y_tgt.ravel()
        flat_m = mask.ravel().astype(np.float32)
        m_sum = float(flat_m.sum()) + 1e-8
        nll = -np.log(np.clip(flat_p[np.arange(B * T), flat_y], 1e-12, 1.0))
        loss = float((nll * flat_m).sum() / m_sum)

        dflat = flat_p.copy()
        dflat[np.arange(B * T), flat_y] -= 1.0
        dflat *= (flat_m[:, None] / m_sum)
        grads = self.backward(dflat.reshape(B, T, V), cache)
        return loss, grads

    def generate(self, tok: BPETokenizer, question: str, max_new: int = 48,
                 temperature: float = 0.35, top_k: int = 12, seed: int = 0) -> str:
        rng = np.random.default_rng(seed)
        seq, _ = tok.encode_qa(question, None, max_len=self.max_seq - 4)
        out = []
        for _ in range(max_new):
            ctx = np.array([seq[-self.max_seq:]], dtype=np.int32)
            logits, _ = self.forward(ctx)
            last = logits[0, -1].astype(np.float64)
            last[PAD_ID] = -1e9
            last[USER_ID] = -1e9
            last[BOT_ID] = -1e9
            if temperature <= 0.05:
                nxt = int(np.argmax(last))
            else:
                scaled = last / temperature
                if 0 < top_k < len(scaled):
                    top_idx = np.argpartition(scaled, -top_k)[-top_k:]
                    filt = np.full_like(scaled, -1e9)
                    filt[top_idx] = scaled[top_idx]
                    scaled = filt
                scaled -= scaled.max()
                p = np.exp(scaled)
                p /= p.sum()
                nxt = int(rng.choice(len(p), p=p))
            if nxt == EOS_ID:
                break
            seq.append(nxt)
            out.append(nxt)
        return tok.decode(out)


def check_gpt_gradients():
    """Strict float64 finite-difference gradient verification on a tiny MiniGPT."""
    global SQRT_2_OVER_PI, GELU_COEF
    SQRT_2_OVER_PI = np.float64(math.sqrt(2.0 / math.pi))
    GELU_COEF = np.float64(0.044715)
    m = MiniGPT(vocab_size=13, max_seq=8, d_model=8, n_layers=1, n_heads=2, d_ff=16, seed=3)
    for k in m.params:
        m.params[k] = m.params[k].astype(np.float64)
    m.inv_sqrt_dh = np.float64(1.0 / math.sqrt(m.d_head))
    x = np.array([[3, 5, 6, 4, 7, 8], [3, 9, 4, 10, 11, 2]], dtype=np.int32)
    y = np.array([[5, 6, 4, 7, 8, 2], [9, 4, 10, 11, 2, 0]], dtype=np.int32)
    mask = np.array([[0.2, 0.2, 1.0, 1.0, 1.0, 1.0], [0.2, 1.0, 1.0, 1.0, 1.0, 0.0]], dtype=np.float64)
    _, grads = m.loss_and_grads(x, y, mask)
    eps = 1e-6
    max_rel = 0.0
    for k in m.params:
        arr = m.params[k]
        g = grads[k]
        for idx in (0, arr.size // 3, arr.size - 1):
            fi = np.unravel_index(idx, arr.shape)
            orig = arr[fi]
            arr[fi] = orig + eps
            lp, _ = m.loss_and_grads(x, y, mask)
            arr[fi] = orig - eps
            lm, _ = m.loss_and_grads(x, y, mask)
            arr[fi] = orig
            num = (lp - lm) / (2 * eps)
            ana = float(g[fi])
            rel = abs(num - ana) / max(1e-7, abs(num) + abs(ana))
            max_rel = max(max_rel, rel)
    SQRT_2_OVER_PI = np.float32(math.sqrt(2.0 / math.pi))
    GELU_COEF = np.float32(0.044715)
    assert max_rel < 1e-4, f"MiniGPT grad check failed! max_rel={max_rel:.2e}"
    print(f"[GradCheck] MiniGPT PASSED (max relative error = {max_rel:.2e})")


def make_gpt_batch(seqs, max_len_cap=80):
    max_t = min(max_len_cap, max(len(s) for s, _ in seqs)) - 1
    max_t = max(1, max_t)
    B = len(seqs)
    x = np.full((B, max_t), PAD_ID, dtype=np.int32)
    y = np.full((B, max_t), PAD_ID, dtype=np.int32)
    m = np.zeros((B, max_t), dtype=np.float32)
    for b, (seq, bot_pos) in enumerate(seqs):
        s = seq[:max_t + 1]
        L = len(s) - 1
        x[b, :L] = s[:L]
        y[b, :L] = s[1:L + 1]
        for t in range(L):
            # y[b, t] is seq[t+1]; predict tokens strictly after <BOT> with weight 1.0
            if (t + 1) > bot_pos:
                m[b, t] = 1.0
            else:
                m[b, t] = 0.12
    return x, y, m


def train_minigpt(dataset: dict):
    entries = dataset["entries"]
    print("\n=== Training Model 2: Mini-GPT Decoder-Only Causal Transformer ===")
    t0 = time.time()

    # Train BPE tokenizer strictly on training questions + short_answers
    bpe_texts = []
    for e in entries:
        for q in e["questions"]:
            bpe_texts.append(q.lower().replace("ё", "е"))
        bpe_texts.append(e["short_answer"].replace("ё", "е"))

    tok = BPETokenizer()
    tok.train(bpe_texts, target_vocab_size=768)
    print(f"  BPE vocab size: {len(tok.vocab)} ({len(tok.merges)} merges)")

    max_seq = 76
    train_seqs = []
    for e in entries:
        sa = e["short_answer"].replace("ё", "е")
        for q in e["questions"][:5]:
            train_seqs.append(tok.encode_qa(q, sa, max_len=max_seq))

    val_seqs = []
    for e in entries:
        sa = e["short_answer"].replace("ё", "е")
        for vq in e["val_questions"][:1]:
            val_seqs.append(tok.encode_qa(vq, sa, max_len=max_seq))

    avg_len = sum(len(s) for s, _ in train_seqs) / len(train_seqs)
    total_toks = sum(len(s) for s, _ in train_seqs)
    print(f"  Train sequences: {len(train_seqs)} (avg {avg_len:.1f} tok, total {total_toks:,} tok)")
    print(f"  Val sequences:   {len(val_seqs)}")

    model = MiniGPT(
        vocab_size=len(tok.vocab),
        max_seq=max_seq,
        d_model=128,
        n_layers=2,
        n_heads=4,
        d_ff=384,
        seed=SEED + 7,
    )
    print(f"  Parameters: {model.count_params():,}")

    epochs = 28
    batch_size = 32
    steps_per_epoch = math.ceil(len(train_seqs) / batch_size)
    total_steps = epochs * steps_per_epoch
    opt = AdamW(model.params, lr=5.0e-3, weight_decay=0.012, beta1=0.9, beta2=0.98)
    rng = random.Random(SEED + 7)

    def eval_val(params_override=None):
        orig = None
        if params_override is not None:
            orig = model.params
            model.params = params_override
        losses = []
        weights = []
        for s in range(0, len(val_seqs), 64):
            xb, yb, mb = make_gpt_batch(val_seqs[s:s + 64], max_seq)
            # Answer-only mask for pure response perplexity
            ans_m = (mb > 0.5).astype(np.float32)
            logits, _ = model.forward(xb)
            probs = softmax(logits, axis=-1)
            B, T, V = probs.shape
            nll = -np.log(np.clip(probs.reshape(B * T, V)[np.arange(B * T), yb.ravel()], 1e-12, 1.0))
            fm = ans_m.ravel()
            losses.append(float((nll * fm).sum()))
            weights.append(float(fm.sum()))
        if orig is not None:
            model.params = orig
        vl = sum(losses) / max(1.0, sum(weights))
        return vl, math.exp(min(20.0, vl))

    init_vl, init_ppl = eval_val()
    print(f"  Init val_loss={init_vl:.3f} (ppl={init_ppl:.1f})", flush=True)

    history = []
    global_step = 0
    best_val_loss = 1e9
    best_params = None

    for ep in range(1, epochs + 1):
        # Jittered length bucketing cuts wasted padding compute by ~2x
        jittered = sorted(train_seqs, key=lambda item: len(item[0]) + rng.uniform(-6.0, 6.0))
        batches = [jittered[s:s + batch_size] for s in range(0, len(jittered), batch_size)]
        rng.shuffle(batches)
        ep_loss = 0.0
        ep_steps = 0
        for batch in batches:
            xb, yb, mb = make_gpt_batch(batch, max_seq)
            lr = cosine_lr(global_step, total_steps, max_lr=5.2e-3, min_lr=2.0e-4, warmup=int(0.06 * total_steps))
            loss, grads = model.loss_and_grads(xb, yb, mb)
            opt.step(grads, lr=lr, clip_norm=1.0)
            ep_loss += loss
            ep_steps += 1
            global_step += 1

        tl = ep_loss / max(1, ep_steps)
        vl, vppl = eval_val()
        history.append({
            "epoch": ep,
            "train_loss": round(tl, 4),
            "val_loss": round(vl, 4),
            "train_ppl": round(math.exp(min(20.0, tl)), 2),
            "val_ppl": round(vppl, 2),
        })
        if ep in (1, 5, 10, 15, 20, 25, epochs):
            print(f"  Epoch {ep:2d}/{epochs} | train_loss={tl:.3f} (ppl={math.exp(min(15,tl)):.1f}) "
                  f"| val_loss={vl:.3f} (ppl={vppl:.1f})", flush=True)
        # Keep the final well-converged weights for crisp generation (and record best val loss too)
        if vl < best_val_loss:
            best_val_loss = vl
            best_params = {k: v.copy() for k, v in model.params.items()}

    # Quantize final weights (slightly better generation coherence on known & paraphrased prompts)
    quant_weights = {}
    deq_params = {}
    for k, v in model.params.items():
        if v.ndim == 2:
            qobj = quantize_int8(v)
            quant_weights[k] = qobj
            deq_params[k] = dequantize_int8(qobj)
        else:
            quant_weights[k] = encode_f32_list(v, 5)
            deq_params[k] = np.array(quant_weights[k], dtype=np.float32)

    final_vl_f32, final_ppl_f32 = eval_val()
    final_vl_i8, final_ppl_i8 = eval_val(deq_params)
    print(f"  Final Float32 val_loss={final_vl_f32:.3f} (ppl={final_ppl_f32:.1f}) | "
          f"Int8 val_loss={final_vl_i8:.3f} (ppl={final_ppl_i8:.1f}) | best_val_loss={best_val_loss:.3f}")

    # Sample live generations with quantized Int8 weights!
    model.params = deq_params
    sample_prompts = [
        "привет",
        "кто ты",
        "что такое python",
        "что такое нейросеть",
        "столица японии",
        "скорость света",
        "расскажи шутку",
        "hello",
    ]
    sample_gens = []
    print("  --- Sample Mini-GPT (Int8) generations ---")
    for sp in sample_prompts:
        g = model.generate(tok, sp, max_new=44, temperature=0.2, top_k=8, seed=42)
        sample_gens.append({"prompt": sp, "output": g})
        print(f"    Q: {sp!r} -> {g}")

    elapsed = time.time() - t0
    print(f"  Done in {elapsed:.1f}s")

    export = {
        "architecture": "MiniGPTCausalTransformer",
        "config": {
            "vocab_size": len(tok.vocab),
            "max_seq": max_seq,
            "d_model": model.d_model,
            "n_layers": model.n_layers,
            "n_heads": model.n_heads,
            "d_ff": model.d_ff,
            "pad_id": PAD_ID,
            "bos_id": BOS_ID,
            "eos_id": EOS_ID,
            "user_id": USER_ID,
            "bot_id": BOT_ID,
            "space_mark": SPACE_MARK,
        },
        "tokenizer": {
            "vocab": tok.vocab,
            "merges": [[a, b] for a, b in tok.merges],
        },
        "weights": quant_weights,
    }

    report = {
        "params": model.count_params(),
        "vocab_size": len(tok.vocab),
        "bpe_merges": len(tok.merges),
        "n_layers": model.n_layers,
        "n_heads": model.n_heads,
        "d_model": model.d_model,
        "d_ff": model.d_ff,
        "max_seq": max_seq,
        "epochs": epochs,
        "tokens_seen": total_toks * epochs,
        "train_seconds": round(elapsed, 2),
        "init_val_loss": round(init_vl, 4),
        "best_val_loss": round(best_val_loss, 4),
        "final_train_loss": history[-1]["train_loss"],
        "final_val_loss_f32": round(final_vl_f32, 4),
        "final_val_loss_int8": round(final_vl_i8, 4),
        "final_val_ppl_int8": round(final_ppl_i8, 2),
        "history": history,
        "sample_generations": sample_gens,
    }
    return export, report


def main():
    import sys
    encoder_only = "--encoder-only" in sys.argv
    t_total = time.time()
    ds_path = DATA_DIR / "dataset.json"
    if not ds_path.exists():
        raise FileNotFoundError(f"{ds_path} not found. Run python3 data/build_dataset.py first.")

    with open(ds_path, "r", encoding="utf-8") as f:
        dataset = json.load(f)

    # Verify manual backprop engine(s) mathematically first!
    check_encoder_gradients()
    if not encoder_only:
        check_gpt_gradients()

    enc_export, enc_report = train_encoder(dataset)
    if encoder_only and (MODEL_DIR / "weights_gpt.json").exists() and (MODEL_DIR / "training_report.json").exists():
        print("\n[--encoder-only] Reusing existing trained Mini-GPT weights & report.", flush=True)
        gpt_export = json.loads((MODEL_DIR / "weights_gpt.json").read_text(encoding="utf-8"))
        gpt_report = json.loads((MODEL_DIR / "training_report.json").read_text(encoding="utf-8"))["minigpt"]
    else:
        gpt_export, gpt_report = train_minigpt(dataset)

    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    ASSETS_MODEL_DIR.mkdir(parents=True, exist_ok=True)

    # Compact knowledge base stored in bundle
    kb = []
    topic_counts = Counter()
    for e in dataset["entries"]:
        topic_counts[e["topic"]] += 1
        kb.append({
            "id": e["id"],
            "topic": e["topic"],
            "lang": e["lang"],
            "title": e["questions"][0],
            "answer": e["answer"],
            "followup": e["followup"],
            "related": e["related"],
        })

    total_params = enc_report["params"] + gpt_report["params"]
    full_report = {
        "model_name": "Искра (Iskra Local AI)",
        "version": "1.0",
        "trained_at_utc": time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime()),
        "total_params": total_params,
        "total_train_seconds": round(time.time() - t_total, 2),
        "dataset": {
            "entries": len(dataset["entries"]),
            "topics": len(dataset["topics"]),
            "topic_counts": {dataset["topics"][k]: topic_counts[k] for k in dataset["topics"]},
            "train_queries": sum(len(e["questions"]) for e in dataset["entries"]),
            "val_queries": sum(len(e["val_questions"]) for e in dataset["entries"]),
            "ood_queries": len(dataset["ood_val_queries"]),
        },
        "encoder": enc_report,
        "minigpt": gpt_report,
    }

    enc_path = MODEL_DIR / "weights_encoder.json"
    gpt_path = MODEL_DIR / "weights_gpt.json"
    rep_path = MODEL_DIR / "training_report.json"

    with open(enc_path, "w", encoding="utf-8") as f:
        json.dump(enc_export, f, ensure_ascii=False, separators=(",", ":"))
    with open(gpt_path, "w", encoding="utf-8") as f:
        json.dump(gpt_export, f, ensure_ascii=False, separators=(",", ":"))
    with open(rep_path, "w", encoding="utf-8") as f:
        json.dump(full_report, f, ensure_ascii=False, indent=2)

    bundle = {
        "meta": {
            "name": "Искра",
            "version": "1.0",
            "total_params": total_params,
            "trained_at_utc": full_report["trained_at_utc"],
        },
        "encoder": enc_export,
        "minigpt": gpt_export,
        "kb": kb,
        "report": full_report,
    }
    bundle_js = "window.__ISKRA_MODEL__ = " + json.dumps(bundle, ensure_ascii=False, separators=(",", ":")) + ";\n"

    bundle_path = MODEL_DIR / "model_bundle.js"
    assets_bundle_path = ASSETS_MODEL_DIR / "model_bundle.js"
    bundle_path.write_text(bundle_js, encoding="utf-8")
    assets_bundle_path.write_text(bundle_js, encoding="utf-8")

    print("\n=== Export Complete ===")
    print(f"  Total parameters: {total_params:,} ({total_params/1e6:.2f}M)")
    print(f"  weights_encoder.json : {enc_path.stat().st_size / 1024:.1f} KB")
    print(f"  weights_gpt.json     : {gpt_path.stat().st_size / 1024:.1f} KB")
    print(f"  training_report.json : {rep_path.stat().st_size / 1024:.1f} KB")
    print(f"  model_bundle.js      : {bundle_path.stat().st_size / 1024:.1f} KB (also synced to Android assets)")
    print(f"  Total elapsed        : {time.time() - t_total:.1f}s")


if __name__ == "__main__":
    main()
