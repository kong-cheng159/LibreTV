/** 使用明确分支，让 Edge 编译器排除整个 Node 启动模块。 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerNode } = await import('./instrumentation-node');
    await registerNode();
  }
}
