package com.github.catvod.crawler;

import android.content.pm.ActivityInfo;

/** Minimal host interface for standard on-device CatVod catalog plugins. */
public class SpiderApi {
    public String getAddress(boolean local) { return ""; }
    public String getPort() { return ""; }
    public int getScreenOrientation() { return ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE; }
    public void log(String message) {}
    public String webParse(String url, String flag) {
        throw new UnsupportedOperationException("此 Spider 需要未接入的网页宿主功能");
    }
}
