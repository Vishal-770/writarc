export function createOperationLock() {
  let active = false;
  return {
    enter() {
      if (active) return false;
      active = true;
      return true;
    },
    release() { active = false; },
  };
}
