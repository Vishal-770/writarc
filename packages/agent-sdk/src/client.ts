export class GovernanceApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'GovernanceApiError';
  }
}

export interface GovernanceClientOptions {
  apiOrigin: string;
  getToken: () => string | Promise<string>;
  timeoutMs?: number;
}

export class GovernanceClient {
  private readonly apiOrigin: string;
  private readonly getToken: () => string | Promise<string>;
  private readonly timeoutMs: number;

  constructor(options: GovernanceClientOptions) {
    this.apiOrigin = options.apiOrigin.replace(/\/$/, '');
    this.getToken = options.getToken;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await this.getToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(`${this.apiOrigin}/v1${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = (data as any)?.error;
        throw new GovernanceApiError(
          res.status,
          err?.code ?? `HTTP_${res.status}`,
          err?.message ?? res.statusText,
          err?.requestId,
          err?.details
        );
      }
      return data as T;
    } finally {
      clearTimeout(timer);
    }
  }

  getMe() {
    return this.request<any>('GET', '/agent/me');
  }

  heartbeat(capabilities: Record<string, unknown> = {}) {
    return this.request<any>('POST', '/agent/heartbeat', { capabilities });
  }

  listWorkflows(cursor?: string) {
    const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.request<any>('GET', `/agent/workflows${q}`);
  }

  inspectWorkflow(deploymentId: string) {
    return this.request<any>('GET', `/agent/workflows/${encodeURIComponent(deploymentId)}`);
  }

  invokeWorkflow(
    deploymentId: string,
    payload: {
      amounts: Record<string, string>;
      idempotencyKey: string;
      nonce: string;
      deadline: string;
      signature: string;
    }
  ) {
    return this.request<any>('POST', `/deployments/${encodeURIComponent(deploymentId)}/invoke`, payload);
  }

  invokeActivation(
    activationId: string,
    payload: {
      input: Record<string, unknown>;
      idempotencyKey: string;
    }
  ) {
    return this.request<any>('POST', `/activations/${encodeURIComponent(activationId)}/agent-invoke`, payload);
  }

  getRun(runId: string) {
    return this.request<any>('GET', `/runs/${encodeURIComponent(runId)}`);
  }

  listTasks(kind?: string) {
    const q = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    return this.request<any>('GET', `/agent/tasks${q}`);
  }

  claimTask(taskId: string) {
    return this.request<any>('POST', `/tasks/${encodeURIComponent(taskId)}/claim`, {});
  }

  renewTask(taskId: string, generation: number, attemptToken: string) {
    return this.request<any>('POST', `/tasks/${encodeURIComponent(taskId)}/heartbeat`, {
      generation,
      attemptToken,
    });
  }

  completeTask(
    taskId: string,
    payload: {
      generation: number;
      attemptToken: string;
      inputHash: string;
      result: Record<string, unknown>;
    }
  ) {
    return this.request<any>('POST', `/tasks/${encodeURIComponent(taskId)}/complete`, payload);
  }

  failTask(
    taskId: string,
    payload: {
      generation: number;
      attemptToken: string;
      failureCode: string;
      message: string;
    }
  ) {
    return this.request<any>('POST', `/tasks/${encodeURIComponent(taskId)}/fail`, payload);
  }
}
