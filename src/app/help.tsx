/** Short answers, shown where the question comes up. */
const TOPICS = {
  users: ['What is a modeled user?', 'A user sends one request, waits until it succeeds or times out, pauses for the think time, and repeats. So slow answers also mean fewer requests. These are not people or browser tabs, and nothing is sent over a network.'],
  demand: ['What is CPU work per request?', 'How much CPU time one request needs at each step, on one full CPU. Models call it service demand. With 250m, a quarter of a CPU, the same work takes four times as long. A component that gets more work than it can finish builds a queue.'],
  predicted: ['What do these numbers mean?', 'They come from simulating every request with the assumptions in the model profile. Throughput counts requests that succeed per second. p95 latency means that 95% of successful requests were at least this fast. Error rate is the share that failed. They help you compare designs. They are not a forecast of production latency.'],
  bottleneck: ['How is the bottleneck found?', 'A component is flagged when it was busy at least 85% of the time and at least one request was waiting on average. That is strong evidence of a limit, but not proof. “Modeled busy” is the share of time the model’s slots were occupied. It is not measured CPU usage.'],
} as const;

export function Help({ topic }: { readonly topic: keyof typeof TOPICS }) {
  const [question, answer] = TOPICS[topic];
  return (
    <details className="help">
      <summary>{question}</summary>
      <p>{answer}</p>
    </details>
  );
}
