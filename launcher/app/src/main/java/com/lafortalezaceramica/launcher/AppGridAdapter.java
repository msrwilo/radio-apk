package com.lafortalezaceramica.launcher;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.ImageView;
import android.widget.TextView;

import java.util.List;

public class AppGridAdapter extends BaseAdapter {

    private final Context context;
    private final List<AppInfo> apps;

    /** Color del nombre de la app; cambia con el modo claro/oscuro. */
    public int colorTexto = 0xFFE3D4BD;

    public AppGridAdapter(Context context, List<AppInfo> apps) {
        this.context = context;
        this.apps = apps;
    }

    @Override
    public int getCount() {
        return apps.size();
    }

    @Override
    public Object getItem(int position) {
        return apps.get(position);
    }

    @Override
    public long getItemId(int position) {
        return position;
    }

    @Override
    public View getView(int position, View convertView, ViewGroup parent) {
        if (convertView == null) {
            convertView = LayoutInflater.from(context).inflate(R.layout.item_app, parent, false);
        }
        AppInfo info = apps.get(position);
        ((ImageView) convertView.findViewById(R.id.iconoApp)).setImageDrawable(info.icon);
        TextView nombre = convertView.findViewById(R.id.nombreApp);
        nombre.setText(info.label);
        nombre.setTextColor(colorTexto);
        return convertView;
    }
}
