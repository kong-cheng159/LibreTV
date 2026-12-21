package com.github.catvod.crawler;

import android.content.Context;
import org.json.JSONObject;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import okhttp3.Dns;
import okhttp3.OkHttpClient;
import java.util.concurrent.TimeUnit;

/**
 * LibreTV's implementation of the public CatVod Spider method signatures.
 * ABI reference: https://github.com/q215613905/TVBoxOS/blob/main/app/src/main/java/com/github/catvod/crawler/Spider.java
 */
public class Spider {
    public String siteKey = "";
    protected static Context mContext;
    public static JSONObject empty = new JSONObject();
    private static final OkHttpClient HTTP = new OkHttpClient.Builder()
        .callTimeout(20, TimeUnit.SECONDS).build();

    public void init(Context context) { mContext = context.getApplicationContext(); }
    public void init(Context context, String extension) { init(context); }
    public void initApi(SpiderApi api) {}
    public String homeContent(boolean filters) { return ""; }
    public String homeVideoContent() { return ""; }
    public String categoryContent(String id, String page, boolean filters, HashMap<String, String> extend) { return ""; }
    public String detailContent(List<String> ids) { return ""; }
    public String searchContent(String query, boolean quick) { return ""; }
    public String searchContent(String query, boolean quick, String page) { return searchContent(query, quick); }
    public String playerContent(String flag, String id, List<String> flags) { return ""; }
    public boolean isVideoFormat(String url) { return false; }
    public boolean manualVideoCheck() { return false; }
    public String liveContent(String url) { return ""; }
    public void cancelByTag() {}
    public void destroy() {}
    public Object[] proxyLocal(Map<String, String> params) { return null; }
    public Object[] proxy(Map<String, String> params) { return proxyLocal(params); }
    public String action(String action) { return null; }
    public static Dns safeDns() { return Dns.SYSTEM; }
    public static OkHttpClient client() { return HTTP; }
}
