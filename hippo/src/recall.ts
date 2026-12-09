import type { RecallIntent } from './schemas.js';

export type Settled<T> = PromiseSettledResult<T>;

type RecallSide<T> = {
  promise: Promise<T>;
  abort: () => void;
  hasResults: (value: T) => boolean;
};

type RecallResults<TMem0, TGraphiti> = {
  mem0Result?: Settled<TMem0>;
  graphitiResult?: Settled<TGraphiti>;
  intentResult: Settled<RecallIntent>;
  ignored_backends: Array<'mem0' | 'graphiti'>;
};

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ status: 'fulfilled' as const, value }),
    (reason) => ({ status: 'rejected' as const, reason })
  );
}

function hasFulfilledResults<T>(result: Settled<T>, hasResults: (value: T) => boolean) {
  return result.status === 'fulfilled' && hasResults(result.value);
}

export async function settleRecallResults<TMem0, TGraphiti>(
  mem0: RecallSide<TMem0>,
  graphiti: RecallSide<TGraphiti>,
  intentPromise: Promise<RecallIntent>
): Promise<RecallResults<TMem0, TGraphiti>> {
  const mem0Settled = settle(mem0.promise);
  const graphitiSettled = settle(graphiti.promise);
  const intentResult = await settle(intentPromise);

  if (intentResult.status === 'rejected') {
    const [mem0Result, graphitiResult] = await Promise.all([mem0Settled, graphitiSettled]);
    return { mem0Result, graphitiResult, intentResult, ignored_backends: [] };
  }

  if (intentResult.value.include_mem0 && !intentResult.value.include_graphiti) {
    const mem0Result = await mem0Settled;
    if (hasFulfilledResults(mem0Result, mem0.hasResults)) {
      graphiti.abort();
      return { mem0Result, intentResult, ignored_backends: ['graphiti'] };
    }
    const graphitiResult = await graphitiSettled;
    return { mem0Result, graphitiResult, intentResult, ignored_backends: [] };
  }

  if (intentResult.value.include_graphiti && !intentResult.value.include_mem0) {
    const graphitiResult = await graphitiSettled;
    if (hasFulfilledResults(graphitiResult, graphiti.hasResults)) {
      mem0.abort();
      return { graphitiResult, intentResult, ignored_backends: ['mem0'] };
    }
    const mem0Result = await mem0Settled;
    return { mem0Result, graphitiResult, intentResult, ignored_backends: [] };
  }

  if (!intentResult.value.include_mem0 && !intentResult.value.include_graphiti) {
    mem0.abort();
    graphiti.abort();
    return { intentResult, ignored_backends: ['mem0', 'graphiti'] };
  }

  const [mem0Result, graphitiResult] = await Promise.all([mem0Settled, graphitiSettled]);
  return { mem0Result, graphitiResult, intentResult, ignored_backends: [] };
}
