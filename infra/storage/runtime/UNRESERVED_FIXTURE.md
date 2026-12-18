# #34 / #136: isolated runtime-shape review fixture
This fixture is only imported by its local Node tests. It does not change the
active runtime stack, synth command, concurrency admission, AWS config, or
deployment workflow. Run `node --test unreserved-baseline.node-spec.mjs` in
this directory.

The synthetic alternative shows what a narrow unreserved template would look
like, without an explicit held reservation or routing resources. An omitted
reservation is **not** a stopped Lambda. The fixture can't rule out an existing
same-account principal invoking the function, an active CloudFormation change,
or an IAM bypass. Its accepted result is not a create action or release approval.
Live account/target absence, budget/stop read-back, concurrency writer
isolation, pinned artifacts and owner approval remain separate prerequisites;
the normal held/nominal modes stay unchanged.
