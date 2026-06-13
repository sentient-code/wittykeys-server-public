/**
 * StructuredLogger — Structured JSON logging for SFOS observability.
 *
 * Outputs JSON lines to stdout (picked up by Cloud Logging → Axiom).
 * Every log entry includes: timestamp, domain, service, operation, trace_id.
 *
 * Usage:
 *   const logger = new StructuredLogger("backend", "claude-proxy");
 *   const trace = logger.startTrace("proxy_request");
 *   logger.info(trace, "request_received", { model: "haiku", tokens: 150 });
 *   logger.endTrace(trace, "success", { cost_usd: 0.0003 });
 */

import * as crypto from "crypto";

export type SFOSDomain = "product" | "backend" | "growth" | "operations" | "business";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface TraceContext {
    trace_id: string;
    parent_id?: string;
    domain: SFOSDomain;
    service: string;
    operation: string;
    started_at: string;
    step_count: number;
}

export interface LogEntry {
    timestamp: string;
    level: LogLevel;
    domain: SFOSDomain;
    service: string;
    operation: string;
    trace_id: string;
    parent_id?: string;
    step: string;
    step_number: number;
    data: Record<string, unknown>;
    duration_ms?: number;
}

export class StructuredLogger {
    private domain: SFOSDomain;
    private service: string;

    constructor(domain: SFOSDomain, service: string) {
        this.domain = domain;
        this.service = service;
    }

    /**
     * Start a new trace for an operation.
     * Returns a TraceContext to pass to subsequent log calls.
     */
    startTrace(operation: string, parentId?: string): TraceContext {
        const trace: TraceContext = {
            trace_id: this.generateTraceId(),
            parent_id: parentId,
            domain: this.domain,
            service: this.service,
            operation,
            started_at: new Date().toISOString(),
            step_count: 0,
        };

        this.emit("info", trace, "trace_start", {});
        return trace;
    }

    /**
     * End a trace with final status and optional summary data.
     */
    endTrace(trace: TraceContext, status: "success" | "error" | "partial", data: Record<string, unknown> = {}): void {
        const duration = Date.now() - new Date(trace.started_at).getTime();
        this.emit("info", trace, "trace_end", {
            status,
            total_steps: trace.step_count,
            duration_ms: duration,
            ...data,
        });
    }

    /**
     * Log at various levels with trace context.
     */
    debug(trace: TraceContext, step: string, data: Record<string, unknown> = {}): void {
        this.emit("debug", trace, step, data);
    }

    info(trace: TraceContext, step: string, data: Record<string, unknown> = {}): void {
        this.emit("info", trace, step, data);
    }

    warn(trace: TraceContext, step: string, data: Record<string, unknown> = {}): void {
        this.emit("warn", trace, step, data);
    }

    error(trace: TraceContext, step: string, data: Record<string, unknown> = {}): void {
        this.emit("error", trace, step, data);
    }

    /**
     * Log without a trace context (for standalone events like startup).
     */
    standalone(level: LogLevel, operation: string, step: string, data: Record<string, unknown> = {}): void {
        const entry: LogEntry = {
            timestamp: new Date().toISOString(),
            level,
            domain: this.domain,
            service: this.service,
            operation,
            trace_id: "standalone",
            step,
            step_number: 0,
            data,
        };
        this.write(entry);
    }

    // --- Internal ---

    private emit(level: LogLevel, trace: TraceContext, step: string, data: Record<string, unknown>): void {
        trace.step_count++;
        const duration = Date.now() - new Date(trace.started_at).getTime();

        const entry: LogEntry = {
            timestamp: new Date().toISOString(),
            level,
            domain: trace.domain,
            service: trace.service,
            operation: trace.operation,
            trace_id: trace.trace_id,
            parent_id: trace.parent_id,
            step,
            step_number: trace.step_count,
            data,
            duration_ms: duration,
        };

        this.write(entry);
    }

    private write(entry: LogEntry): void {
        // Cloud Logging picks up structured JSON from stdout
        // Using console.log ensures it's captured by GCP
        const jsonLine = JSON.stringify(entry);

        if (entry.level === "error") {
            console.error(jsonLine);
        } else if (entry.level === "warn") {
            console.warn(jsonLine);
        } else {
            console.log(jsonLine);
        }
    }

    private generateTraceId(): string {
        const timestamp = Date.now().toString(36);
        const random = crypto.randomBytes(6).toString("hex");
        return `sfos_${this.domain}_${timestamp}_${random}`;
    }
}

/**
 * Pre-configured logger instances for each backend service.
 * Import these directly instead of creating new StructuredLogger instances.
 */
export const BackendLoggers = {
    claudeProxy: new StructuredLogger("backend", "claude-proxy"),
    smartReply: new StructuredLogger("backend", "smart-reply"),
    subscription: new StructuredLogger("backend", "subscription"),
    segmentation: new StructuredLogger("backend", "segmentation"),
    campaign: new StructuredLogger("backend", "campaign"),
    delivery: new StructuredLogger("backend", "delivery"),
    tracking: new StructuredLogger("backend", "tracking"),
    analytics: new StructuredLogger("backend", "analytics"),
    health: new StructuredLogger("backend", "health"),
    notion: new StructuredLogger("backend", "notion"),
};
