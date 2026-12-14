package com.lafortalezaceramica.launcher;

import android.content.ComponentName;
import android.graphics.drawable.Drawable;

public class AppInfo {
    public final String label;
    public final Drawable icon;
    public final ComponentName component;

    public AppInfo(String label, Drawable icon, ComponentName component) {
        this.label = label;
        this.icon = icon;
        this.component = component;
    }
}
