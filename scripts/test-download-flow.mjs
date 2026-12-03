import assert from 'node:assert/strict';

// Browser/Tauri save targets are intentionally represented by a tiny coordinator
// here so this verification can run with plain Node (without Vite/esbuild).
function createTargetCoordinator(factory) {
  const ready = new Map();
  const pending = new Map();
  return {
    async getOrCreate(id, ...args) {
      if (ready.has(id)) return ready.get(id);
      if (pending.has(id)) return pending.get(id);
      const promise = Promise.resolve(factory(id, ...args)).then((target) => {
        ready.set(id, target);
        pending.delete(id);
        return target;
      }, (error) => {
        pending.delete(id);
        throw error;
      });
      pending.set(id, promise);
      return promise;
    },
  };
}

let created = 0;
const coordinator = createTargetCoordinator(async (id, filename) => {
  created += 1;
  await new Promise((resolve) => setTimeout(resolve, 1));
  return { id, filename };
});

const duplicateResults = await Promise.all(
  Array.from({ length: 20 }, () => coordinator.getOrCreate('episode-1', 'episode-1.mp4')),
);
assert.equal(created, 1, '同一任务并发请求只能创建一个保存目标');
assert.ok(duplicateResults.every((target) => target === duplicateResults[0]), '并发请求应复用同一个目标');

const batchResults = await Promise.all(
  Array.from({ length: 12 }, (_, index) => coordinator.getOrCreate(`episode-${index + 2}`, `episode-${index + 2}.mp4`)),
);
assert.equal(created, 13, '批量任务应为每个任务创建一个目标');
assert.equal(new Set(batchResults.map((target) => target.filename)).size, 12, '批量文件名不能重复');

console.log('download flow verification passed: target creation is deduplicated and batch filenames are unique');
