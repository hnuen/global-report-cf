"use client";
import { ALERT_PROGRAMS } from "@/src/lib/alert-programs";
import { ALERT_SOURCE_GROUPS, unitsOfGroup, type AlertSourceGroupInfo } from "@/src/lib/alert-sources";

const GROUPS: readonly AlertSourceGroupInfo[] = ALERT_SOURCE_GROUPS;

/** Toggle chips for sanctions programs. `value` = the program keys switched on. */
export function ProgramPicker({ value, onChange, label = "Sanctions programs" }: {
  value: string[]; onChange: (next: string[]) => void; label?: string;
}) {
  const on = new Set(value);
  const toggle = (key: string) => onChange(ALERT_PROGRAMS.map(p => p.key).filter(k => k === key ? !on.has(k) : on.has(k)));
  return (
    <div className="adm-chips" role="group" aria-label={label}>
      {ALERT_PROGRAMS.map(p => (
        <button key={p.key} type="button" className="adm-chip" aria-pressed={on.has(p.key)} title={p.hint} onClick={() => toggle(p.key)}>
          {p.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Sources by group. `value` = the source units switched on (a group's
 * individual sources, or the group key when it is a single publisher).
 * The group button turns the whole group on or off.
 */
export function SourcePicker({ value, onChange, label = "Sources" }: {
  value: string[]; onChange: (next: string[]) => void; label?: string;
}) {
  const on = new Set(value);
  const order = GROUPS.flatMap(unitsOfGroup);
  const set = (units: string[], state: boolean) => {
    const next = new Set(on);
    for (const unit of units) { if (state) next.add(unit); else next.delete(unit); }
    onChange(order.filter(unit => next.has(unit)));
  };
  return (
    <div className="adm-srcgroups" role="group" aria-label={label}>
      {GROUPS.map(group => {
        const units = unitsOfGroup(group);
        const count = units.filter(unit => on.has(unit)).length;
        const pressed = count === units.length ? true : count === 0 ? false : "mixed" as const;
        return (
          <div className="adm-srcgroup" key={group.key}>
            <div>
              <button type="button" className="adm-chip adm-chip--group" aria-pressed={pressed}
                onClick={() => set(units, count !== units.length)}>
                {group.label}
              </button>
              {!group.government && <div className="adm-muted adm-srcnote">Public news is opt-in</div>}
            </div>
            {group.sources.length > 0 && (
              <div className="adm-chips">
                {group.sources.map(source => (
                  <button key={source.key} type="button" className="adm-chip" aria-pressed={on.has(source.key)}
                    onClick={() => set([source.key], !on.has(source.key))}>
                    {source.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
