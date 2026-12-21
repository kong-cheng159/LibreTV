package com.github.catvod.crawler;

/** Legacy plugin logging ABI. Arbitrary plugin-provided logs are not exposed. */
public final class SpiderDebug {
    private SpiderDebug() {}
    public static void log(Throwable error) {}
    public static void log(String message) {}
    public static String ec(int index) { return ""; }
}
