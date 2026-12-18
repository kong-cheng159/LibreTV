package app.libretv.source

object SamplePayloads {
    val SEARCH = """
        {"list":[{"vod_id":100,"vod_name":"示例剧","vod_pic":"https://img.example.com/cover.jpg","type_name":"剧情","vod_year":"2024","vod_remarks":"更新至2集"}]}
    """.trim()

    val DETAIL: String = run {
        val dollar = "${'$'}"
        val lineBreak = dollar + dollar + dollar
        val hls = "第1集" + dollar + "https://media.example.com/ep1/index.m3u8#第2集" + dollar +
            "https://media.example.com/ep2/index.m3u8"
        val mp4 = "第1集" + dollar + "https://media.example.com/ep1.mp4#第2集" + dollar +
            "https://media.example.com/ep2.mp4"
        """{"list":[{"vod_id":100,"vod_name":"示例剧","vod_pic":"https://img.example.com/cover.jpg","vod_year":"2024","type_name":"剧情","vod_content":"用于本地界面的脱敏样本","vod_play_from":"线路甲${lineBreak}线路乙","vod_play_url":"${hls}${lineBreak}${mp4}"}]}"""
    }
}
