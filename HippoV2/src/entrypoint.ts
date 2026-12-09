export type HippoEntrypointDependencies = {
  stdinIsTTY: boolean;
  runSetup(args: string[]): Promise<void>;
  runCliCommand(args: string[]): Promise<boolean>;
  runInteractiveCli(): Promise<void>;
  runStdioServer(): Promise<void>;
};

export async function dispatchHippoMode(args: string[], dependencies: HippoEntrypointDependencies): Promise<void> {
  const [mode, ...modeArgs] = args;

  if (mode === 'setup') {
    await dependencies.runSetup(modeArgs);
    return;
  }

  if (mode === 'mcp' || mode === 'stdio') {
    await dependencies.runStdioServer();
    return;
  }

  if (mode === 'cli') {
    if (await dependencies.runCliCommand(modeArgs)) return;
    await dependencies.runInteractiveCli();
    return;
  }

  if (await dependencies.runCliCommand(args)) return;
  if (dependencies.stdinIsTTY) {
    await dependencies.runInteractiveCli();
    return;
  }
  await dependencies.runStdioServer();
}
