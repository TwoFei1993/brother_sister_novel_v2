import { useState } from 'react';

const COLLAPSE_KEY = 'create-shelf-collapse-v1';

function loadCollapsed(): string[] {
  try {
    const raw = localStorage.getItem(COLLAPSE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function useCollapsedGroups() {
  const [collapsed, setCollapsed] = useState<string[]>(loadCollapsed);

  function updateGroups(tags: string[]): void {
    setCollapsed(tags);
    try {
      localStorage.setItem(COLLAPSE_KEY, JSON.stringify(tags));
    } catch {
      // 存储不可用时仍能在本页折叠。
    }
  }

  return { collapsed, updateGroups };
}
