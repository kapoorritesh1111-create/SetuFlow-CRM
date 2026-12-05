export function mockEnvironment(t, variables) {
  const previous = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  const apply = (entries) => {
    for (const [key, value] of Object.entries(entries)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  t.after(() => apply(previous));
  apply(variables);
}
