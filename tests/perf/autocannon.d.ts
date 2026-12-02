// Minimal typings for the parts of autocannon used by tests/perf/run-latency.ts (the package ships none).
declare module "autocannon" {
  import type { EventEmitter } from "events";

  type Options = {
    url: string;
    connections?: number;
    duration?: number;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    /** Request sequence each connection loops over (M02/T6 cycle budgets). */
    requests?: Array<{ method?: string; path?: string; headers?: Record<string, string>; body?: string }>;
    /** Total number of requests, then stop (overrides duration; M04/T7 upload budgets). */
    amount?: number;
  };

  type Result = {
    requests: { total: number; average: number };
    non2xx: number;
    errors: number;
    timeouts: number;
  };

  interface Instance extends EventEmitter {
    on(event: "response", listener: (client: unknown, statusCode: number, resBytes: number, responseTime: number) => void): this;
    on(event: "done", listener: (result: Result) => void): this;
    on(event: "error", listener: (error: Error) => void): this;
    stop(): void;
  }

  function autocannon(options: Options): Instance;
  export default autocannon;
}
