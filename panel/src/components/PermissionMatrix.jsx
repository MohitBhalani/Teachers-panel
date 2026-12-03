import { Lock } from 'lucide-react';
import { Switch } from './common';

// A permission list plus everything it automatically includes (e.g. "manage" includes "view")
export const expandKeys = (keys, implies = {}) => {
  const set = new Set(keys);
  keys.forEach((k) => (implies[k] || []).forEach((i) => set.add(i)));
  return set;
};

/**
 * Grouped permission toggles.
 *  catalog : { groups: [{ group, items: [{ key, label, description }] }], implies }
 *  value   : array of permission keys that are ON
 *  baseKeys: (optional) the role defaults - toggles that differ from it get a "custom" badge
 */
export default function PermissionMatrix({ catalog, value, onChange, baseKeys }) {
  if (!catalog) return null;
  const { implies } = catalog;
  const on = expandKeys(value, implies);
  const base = baseKeys ? expandKeys(baseKeys, implies) : null;

  // who forces a key on? (e.g. selection.view is forced by selection.manage)
  const forcedBy = (key) => Object.entries(implies).find(([k, list]) => list.includes(key) && on.has(k))?.[0];

  const toggle = (key, next) => {
    const set = new Set(value);
    if (next) {
      set.add(key);
      (implies[key] || []).forEach((i) => set.add(i));
    } else {
      set.delete(key);
    }
    onChange([...set]);
  };

  const labelOf = (key) => catalog.groups.flatMap((g) => g.items).find((i) => i.key === key)?.label || key;

  return (
    <div className="perm-groups">
      {catalog.groups.map((g) => (
        <div className="perm-group" key={g.group}>
          <div className="perm-title">{g.group}</div>
          {g.items.map((it) => {
            const forced = forcedBy(it.key);
            const custom = base && on.has(it.key) !== base.has(it.key);
            return (
              <div key={it.key} className={forced ? 'perm-locked' : ''}>
                <Switch
                  checked={on.has(it.key)}
                  onChange={(v) => !forced && toggle(it.key, v)}
                  title={<>{it.label}{custom && <span className="badge orange" style={{ marginLeft: 8 }}>custom</span>}{forced && <Lock size={12} style={{ marginLeft: 8, verticalAlign: -1 }} />}</>}
                  desc={forced ? `Included in "${labelOf(forced)}".` : it.description}
                />
              </div>
            );
          })}
        </div>
      ))}
      <p className="hint muted">Question Bank (viewing questions) and the Dashboard are always visible. Teachers and Roles can only be managed by the Super Admin.</p>
    </div>
  );
}
