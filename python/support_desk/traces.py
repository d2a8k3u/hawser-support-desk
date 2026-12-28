import json
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path

from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor, SpanExporter, SpanExportResult
from opentelemetry.trace import format_span_id, format_trace_id

TRACES_VARIABLE = "SUPPORT_DESK_TRACES"
NS_PER_S = 1_000_000_000
NS_PER_MS = 1_000_000


class JsonLinesExporter(SpanExporter):
    def __init__(self, path: Path) -> None:
        self._path = path

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        with self._path.open("a") as file:
            file.writelines(f"{json.dumps(span_record(span))}\n" for span in spans)
        return SpanExportResult.SUCCESS


def open_tracer_provider(path: Path, environ: Mapping[str, str]) -> TracerProvider | None:
    if environ.get(TRACES_VARIABLE) != "1":
        return None
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(JsonLinesExporter(path)))
    return provider


def span_record(span: ReadableSpan) -> dict[str, object]:
    started_ns, ended_ns = span.start_time or 0, span.end_time or 0
    return {
        "trace_id": format_trace_id(span.context.trace_id),
        "span_id": format_span_id(span.context.span_id),
        "parent_span_id": format_span_id(span.parent.span_id) if span.parent else None,
        "name": span.name,
        "started_at": datetime.fromtimestamp(started_ns / NS_PER_S, UTC).isoformat(),
        "duration_ms": (ended_ns - started_ns) / NS_PER_MS,
        "attributes": dict(span.attributes or {}),
    }
