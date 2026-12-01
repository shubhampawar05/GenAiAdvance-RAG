# Node.js & JavaScript Notes

## Temporal Dead Zone (TDZ)
Variables declared with `let` and `const` are hoisted to the top of their block, but they are not
initialized. The period between entering the scope and the line where the variable is declared is
called the Temporal Dead Zone. Accessing the variable inside the TDZ throws a `ReferenceError`
("Cannot access 'x' before initialization"). `var` declarations, by contrast, are hoisted and
initialized with `undefined`, so reading them early returns `undefined` instead of throwing.

## Event Loop
Node.js runs JavaScript on a single thread. Asynchronous work (I/O, timers) is handed to libuv, and
callbacks are queued. The event loop moves through phases: timers, pending callbacks, poll, check
(`setImmediate`), and close callbacks. Microtasks (resolved Promises, `queueMicrotask`) and
`process.nextTick` callbacks run between each phase, with `nextTick` running before Promise microtasks.

## Streams
Streams process data piece by piece instead of loading it all into memory. There are four types:
Readable, Writable, Duplex and Transform. Backpressure happens when a writable stream cannot keep up;
`pipe()` and `stream.pipeline()` handle it automatically.

## Worker Threads vs Child Processes
`worker_threads` run JavaScript in parallel threads that can share memory through `SharedArrayBuffer`.
`child_process` starts a separate OS process with its own memory. Use workers for CPU-heavy JS work and
child processes for running other programs.
