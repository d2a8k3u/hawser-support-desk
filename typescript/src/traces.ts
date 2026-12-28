import { appendFileSync } from "node:fs";

import { ExportResultCode, hrTimeToMilliseconds, type ExportResult } from "@opentelemetry/core";
import { SimpleSpanProcessor, TracerProvider, type ReadableSpan, type SpanExporter } from "@opentelemetry/sdk-trace";

const TRACES_VARIABLE = "SUPPORT_DESK_TRACES";

class JsonLinesExporter implements SpanExporter {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  export(spans: readonly ReadableSpan[], done: (result: ExportResult) => void): void {
    appendFileSync(this.#path, spans.map((span) => `${JSON.stringify(spanRecord(span))}\n`).join(""));
    done({ code: ExportResultCode.SUCCESS });
  }

  async shutdown(): Promise<void> {}
}

export function openTracerProvider(
  path: string,
  env: Readonly<Record<string, string | undefined>>,
): TracerProvider | undefined {
  if (env[TRACES_VARIABLE] !== "1") {
    return undefined;
  }
  return new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: new JsonLinesExporter(path) })],
  });
}

function spanRecord(span: ReadableSpan): Record<string, unknown> {
  const { traceId, spanId } = span.spanContext();
  return {
    trace_id: traceId,
    span_id: spanId,
    parent_span_id: span.parentSpanContext?.spanId ?? null,
    name: span.name,
    started_at: new Date(hrTimeToMilliseconds(span.startTime)).toISOString(),
    duration_ms: hrTimeToMilliseconds(span.duration),
    attributes: span.attributes,
  };
}
