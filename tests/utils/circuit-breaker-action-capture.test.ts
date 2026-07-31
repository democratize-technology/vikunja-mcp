/**
 * Regression tests for the shared circuit breaker capturing the first operation.
 *
 * `withRetry` used to build its breaker as `createCircuitBreaker(operation,
 * 'anonymous', opts)` and then call `breaker.fire()`. The registry returns the
 * already-registered breaker for a given name, and opossum freezes the action in
 * its constructor (`this.action = action`), so the first operation to reach
 * `withRetry` in a process was captured and every later call re-executed that one
 * instead -- while reporting success to the caller.
 *
 * Symptoms this produced against a live Vikunja instance:
 *  - applying two labels applied the first one twice and the second one never;
 *  - removing a label never removed it, yet answered that it had;
 *  - creating a task with labels reset the labels of the previously created task.
 *
 * Note for anyone extending these tests: the pre-existing
 * circuit-breaker-integration suite could not catch this, because it reused the
 * SAME mock for every call. Two DISTINCT spies are what makes the bug visible.
 */
import { withRetry, circuitBreakerRegistry } from '../../src/utils/retry';

describe('circuit breaker must not capture the first operation', () => {
  beforeEach(() => {
    circuitBreakerRegistry.resetAll?.();
  });

  it('runs EACH operation instead of replaying the first one', async () => {
    const a = jest.fn(async () => 'A');
    const b = jest.fn(async () => 'B');

    const r1 = await withRetry(a, {});
    const r2 = await withRetry(b, {});
    const r3 = await withRetry(b, {});

    // What the caller gets back
    expect(r1).toBe('A');
    expect(r2).toBe('B'); // returned 'A' with the bug
    expect(r3).toBe('B');

    // What actually ran -- where the bug is visible undisguised
    expect(a).toHaveBeenCalledTimes(1); // with the bug: 3
    expect(b).toHaveBeenCalledTimes(2); // with the bug: 0
  });

  it('isolates families: a distinct breaker per circuitBreakerName', async () => {
    const labels = jest.fn(async () => 'labels');
    const creation = jest.fn(async () => 'creation');

    await withRetry(labels, { circuitBreakerName: 'vikunja-labels' });
    await withRetry(creation, { circuitBreakerName: 'vikunja-task-create' });

    expect(labels).toHaveBeenCalledTimes(1);
    expect(creation).toHaveBeenCalledTimes(1);
  });

  it('still propagates the error when the operation genuinely fails', async () => {
    const broken = jest.fn(async () => {
      throw new Error('real failure');
    });
    await expect(withRetry(broken, { maxRetries: 0 })).rejects.toThrow('real failure');
    expect(broken).toHaveBeenCalled();
  });

  it('repeated 401/permission errors do NOT open the circuit', async () => {
    // Real scenario: an API token missing a nested scope returns 401 on several
    // writes. That used to open the circuit and leave "Breaker is open" for the
    // whole family of write operations, masking the actual permission problem.
    class AuthErr extends Error {
      statusCode = 401;
      constructor() {
        super('401 invalid token');
      }
    }
    let breakerOpen = 0;
    for (let i = 0; i < 8; i++) {
      try {
        await withRetry(
          async () => {
            throw new AuthErr();
          },
          { circuitBreakerName: 'auth-regression', maxRetries: 0, shouldRetry: () => false },
        );
      } catch (e) {
        if (String((e as Error).message).includes('Breaker is open')) breakerOpen++;
      }
    }
    expect(breakerOpen).toBe(0);
  });

  it('a genuine service failure (500) still opens the circuit', async () => {
    class SrvErr extends Error {
      statusCode = 500;
      constructor() {
        super('500 server error');
      }
    }
    let opened = 0;
    for (let i = 0; i < 10; i++) {
      try {
        await withRetry(
          async () => {
            throw new SrvErr();
          },
          { circuitBreakerName: 'svc-regression', maxRetries: 0, shouldRetry: () => false },
        );
      } catch (e) {
        if (String((e as Error).message).includes('Breaker is open')) opened++;
      }
    }
    expect(opened).toBeGreaterThan(0);
  });
});
