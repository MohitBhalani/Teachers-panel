import { useEffect, useState } from 'react';
import api from '../services/api';

const BASE = '/panel/selection';
// Board -> Standard -> Medium -> Subject -> Chapter
const ORDER = ['board', 'standard', 'medium', 'subject', 'chapter'];
const LABEL = { board: 'Board', standard: 'Standard', medium: 'Medium', subject: 'Subject', chapter: 'Chapter' };
const PATH = { board: 'boards', standard: 'standards', medium: 'mediums', subject: 'subjects', chapter: 'chapters' };
// Changing a level clears the levels that depend on it (medium is global, so board does not clear it)
const RESETS = {
  board: ['standard', 'subject', 'chapter'],
  standard: ['subject', 'chapter'],
  medium: ['subject', 'chapter'],
  subject: ['chapter'],
  chapter: [],
};

/**
 * Loads the options of one level. `params` decides what is fetched; `enabled` false = nothing to load yet.
 */
function useOptions(level, params, enabled, activeOnly, reloadKey) {
  const [opts, setOpts] = useState([]);
  const key = JSON.stringify(params);
  useEffect(() => {
    if (!enabled) { setOpts([]); return undefined; }
    let alive = true;
    const p = { limit: 500, ...JSON.parse(key) };
    if (activeOnly) p.isActive = true;
    api.get(`${BASE}/${PATH[level]}`, { params: p })
      .then((r) => alive && setOpts(r.data.data.items))
      .catch(() => alive && setOpts([]));
    return () => { alive = false; };
  }, [level, key, enabled, activeOnly, reloadKey]);
  return opts;
}

/**
 * Board -> Standard -> Medium -> Subject -> Chapter cascading dropdowns.
 * value: { board, standard, medium, subject, chapter }   onChange(nextValue)
 * levels: which levels to show (default: all)
 * optionalLevels: levels that may stay empty (shown as "All ...", and they do not block the next level)
 */
export default function CascadeSelect({
  value, onChange, levels = ORDER, activeOnly = false, autoBoard = true,
  required = false, fieldClass = 'field', reloadKey = 0, optionalLevels = [],
}) {
  const on = (l) => levels.includes(l);
  const optional = (l) => optionalLevels.includes(l);
  const v = (k) => value[k] || '';

  // What each level needs before it can load / be chosen
  const needs = {
    board: [],
    standard: ['board'],
    medium: ['standard'],
    subject: on('medium') && !optional('medium') ? ['standard', 'medium'] : ['standard'],
    chapter: ['subject'],
  };
  const ready = (l) => needs[l].every((k) => v(k));

  const boards = useOptions('board', {}, on('board'), activeOnly, reloadKey);
  const standards = useOptions('standard', { board: v('board') }, on('standard') && ready('standard'), activeOnly, reloadKey);
  const mediums = useOptions('medium', {}, on('medium'), activeOnly, reloadKey);
  const subjects = useOptions('subject', { standard: v('standard'), ...(on('medium') && v('medium') ? { medium: v('medium') } : {}) }, on('subject') && ready('subject'), activeOnly, reloadKey);
  const chapters = useOptions('chapter', { subject: v('subject') }, on('chapter') && ready('chapter'), activeOnly, reloadKey);
  const optsBy = { board: boards, standard: standards, medium: mediums, subject: subjects, chapter: chapters };

  // Auto-select the default board (GSEB)
  useEffect(() => {
    if (!autoBoard || value.board || !boards.length) return;
    const d = boards.find((b) => b.isDefault) || boards[0];
    onChange({ ...value, board: d._id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boards, autoBoard, value.board]);

  const change = (level, id) => {
    const next = { ...value, [level]: id };
    RESETS[level].forEach((l) => { next[l] = ''; });
    onChange(next);
  };

  const labelOf = (level, o) => {
    // when the medium dropdown is not shown, tell same-named subjects apart
    if (level === 'subject' && !on('medium') && o.medium?.name) return `${o.name} · ${o.medium.name}`;
    return o.name;
  };

  return (
    <>
      {levels.map((level) => {
        const missing = needs[level].find((k) => !v(k));
        const disabled = !!missing;
        return (
          <div className={fieldClass} key={level}>
            <label>{LABEL[level]}{required && !optional(level) && ' *'}</label>
            <select
              className="select"
              value={v(level)}
              required={required && !optional(level)}
              disabled={disabled}
              onChange={(e) => change(level, e.target.value)}
            >
              <option value="">
                {disabled
                  ? `Select ${LABEL[missing].toLowerCase()} first`
                  : optional(level) ? `All ${LABEL[level].toLowerCase()}${level === 'medium' ? 's' : 's'}` : `Select ${LABEL[level].toLowerCase()}`}
              </option>
              {optsBy[level].map((o) => <option key={o._id} value={o._id}>{labelOf(level, o)}</option>)}
            </select>
          </div>
        );
      })}
    </>
  );
}
