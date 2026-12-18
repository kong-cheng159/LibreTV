package app.libretv.data

import app.libretv.source.AppleCmsClient
import app.libretv.source.DetailLoad
import app.libretv.source.FailureKind
import app.libretv.source.FetchResult
import app.libretv.source.SamplePayloads
import app.libretv.source.SourceOutcome
import kotlinx.coroutines.delay

class FakeCatalogGateway : CatalogGateway {
    private val client = AppleCmsClient { url, _, _ ->
        when {
            "down.example" in url -> FetchResult(0, "", url, FailureKind.UNREACHABLE)
            "bad-format.example" in url -> FetchResult(200, "not-json", url, null)
            "ac=videolist" in url && "wd=" in url -> FetchResult(200, SamplePayloads.SEARCH, url, null)
            "ids=" in url -> FetchResult(200, SamplePayloads.DETAIL, url, null)
            else -> FetchResult(404, "", url, FailureKind.HTTP_REJECTED)
        }
    }

    override suspend fun search(source: StoredSource, query: String): SourceOutcome {
        if ("slow.example" in source.apiUrl) delay(350) else delay(40)
        return client.search(source.name, source.sourceId, source.apiUrl, source.allowCleartext, query)
    }

    override suspend fun detail(source: StoredSource, vodId: String): DetailLoad {
        delay(40)
        return client.detail(source.name, source.apiUrl, source.detailUrl, source.allowCleartext, vodId)
    }
}
