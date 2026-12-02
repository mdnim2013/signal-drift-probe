# Search-Interest Telemetry Sampler

Lightweight scheduled sampler that measures public search-interest velocity, entity momentum, and related query shifts across regions and intervals, posting normalized telemetry JSON to a configured webhook endpoint.

## Required Secrets
- `WP_ENDPOINT`: Target REST base URL (ending with `/`)
- `INGEST_KEY`: Shared authentication header key
