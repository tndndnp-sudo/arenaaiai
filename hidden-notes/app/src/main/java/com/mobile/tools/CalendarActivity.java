package com.mobile.tools;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AbsListView;
import android.widget.BaseAdapter;
import android.widget.GridView;
import android.widget.TextView;

import java.util.Calendar;

/**
 * Маскировка «Календарь». Скрытое открытие хранилища:
 * долгое нажатие на название месяца.
 */
public class CalendarActivity extends Activity {

    private static final String[] MONTHS = {
            "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
            "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
    };

    private TextView titleView;
    private GridView grid;
    private int year;
    private int month;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_calendar);

        Calendar now = Calendar.getInstance();
        year = now.get(Calendar.YEAR);
        month = now.get(Calendar.MONTH);

        titleView = (TextView) findViewById(R.id.calTitle);
        grid = (GridView) findViewById(R.id.calGrid);

        findViewById(R.id.calPrev).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                month--;
                if (month < 0) {
                    month = 11;
                    year--;
                }
                refresh();
            }
        });
        findViewById(R.id.calNext).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                month++;
                if (month > 11) {
                    month = 0;
                    year++;
                }
                refresh();
            }
        });
        titleView.setOnLongClickListener(new View.OnLongClickListener() {
            public boolean onLongClick(View v) {
                startActivity(new Intent(CalendarActivity.this, PinActivity.class));
                return true;
            }
        });

        grid.setAdapter(new DayAdapter());
        refresh();
    }

    private void refresh() {
        titleView.setText(MONTHS[month] + " " + year);
        ((BaseAdapter) grid.getAdapter()).notifyDataSetChanged();
    }

    private int firstOffset() {
        Calendar first = Calendar.getInstance();
        first.set(year, month, 1);
        int dow = first.get(Calendar.DAY_OF_WEEK);
        return (dow - Calendar.MONDAY + 7) % 7;
    }

    private int daysInMonth() {
        Calendar c = Calendar.getInstance();
        c.set(year, month, 1);
        return c.getActualMaximum(Calendar.DAY_OF_MONTH);
    }

    private int dp(float d) {
        return (int) (d * getResources().getDisplayMetrics().density + 0.5f);
    }

    private class DayAdapter extends BaseAdapter {

        public int getCount() {
            return firstOffset() + daysInMonth();
        }

        public Object getItem(int position) {
            return position;
        }

        public long getItemId(int position) {
            return position;
        }

        public View getView(int position, View convertView, ViewGroup parent) {
            TextView cell;
            if (convertView instanceof TextView) {
                cell = (TextView) convertView;
            } else {
                cell = new TextView(CalendarActivity.this);
                cell.setLayoutParams(new AbsListView.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, dp(48)));
                cell.setGravity(android.view.Gravity.CENTER);
                cell.setTextSize(15);
            }

            int offset = firstOffset();
            if (position < offset) {
                cell.setText("");
                cell.setBackgroundResource(0);
                cell.setTextColor(Color.TRANSPARENT);
                return cell;
            }

            int day = position - offset + 1;
            cell.setText(String.valueOf(day));

            Calendar today = Calendar.getInstance();
            boolean isToday = year == today.get(Calendar.YEAR)
                    && month == today.get(Calendar.MONTH)
                    && day == today.get(Calendar.DAY_OF_MONTH);
            if (isToday) {
                cell.setBackgroundResource(R.drawable.cell_today);
                cell.setTextColor(Color.WHITE);
            } else {
                cell.setBackgroundResource(0);
                cell.setTextColor(0xFF212121);
            }
            return cell;
        }
    }
}
