import { useEffect, useState } from 'react';
import api from '../services/api';

const BASE = '/panel/selection/options';
// Board -> Medium -> Standard -> Subject -> Chapter (every level only shows what is LINKED to the levels above it)
const ORDER = ['board', 'medium', 'standard', 'subject', 'chapter'];
const LABEL = { board: 'Board', medium: 'Medium', standard: 'Standard', subject: 'Subject', chapter: 'Chapter' };
const PATH = { board: 'boards', medium: 'mediums', standard: 'standards', subject: 'subjects', chapter: 'chapters' };
// Changing a level clears every level below it
const RESETS = {
  board: ['medium', 'standard', 'subject', 'chapter'],
  medium: ['standard', 'subject', 'chapter'],
  standard: ['subject', 'chapter'],
  subject: ['chapter'],
  chapter: [],
};

/** Loads the options of one level. `params` decides what is fetched; `enabled` false = nothing to load yet. */
function useOptions(level, params, enabled, activeOnly, reloadKey) {
  const [opts, setOpts] = useState([]);
  const key = JSON.stringify(params);
  useEffect(() => {
    if (!enabled) { setOpts([]); return undefined; }
    let alive = true;
    const p = { ...JSON.parse(key) };
    if (activeOnly) p.isActive = true;
    api.get(`${BASE}/${PATH[level]}`, { params: p })
      .then((r) => alive && setOpts(r.data.data.items))
      .catch(() => alive && setOpts([]));
    return () => { alive = false; };
  }, [level, key, enabled, activeOnly, reloadKey]);
  return opts;
}

/**
 * Board -> Medium -> Standard -> Subject -> Chapter cascading dropdowns (options come from the mapping APIs).
 * value: { board, medium, standard, subject, chapter }   onChange(nextValue)
 *   subject = the subject COMBINATION id (board + medium + standard + subject), chapter = chapter id
 * levels: which levels to show (always rendered in hierarchy order)
 * optionalLevels: levels that may stay empty (shown as "All ...", they do not block the next level)
 */
export default function CascadeSelect({
  value, onChange, levels = ORDER, activeOnly = false, autoBoard = true,
  required = false, fieldClass = 'field', reloadKey = 0, optionalLevels = [],
}) {
  const shown = ORDER.filter((l) => levels.includes(l));
  const on = (l) => shown.includes(l);
  const optional = (l) => optionalLevels.includes(l);
  const v = (k) => value[k] || '';

  // What each level needs before it can load / be chosen (an optional medium does not block)
  const needMedium = on('medium') && !optional('medium') ? ['medium'] : [];
  const needs = {
    board: [],
    medium: ['board'],
    standard: ['board', ...needMedium],
    subject: ['board', ...needMedium, 'standard'],
    chapter: ['subject'],
  };
  const ready = (l) => needs[l].every((k) => v(k));
  const withMedium = on('medium') && v('medium') ? { medium: v('medium') } : {};

  const boards = useOptions('board', {}, on('board'), activeOnly, reloadKey);
  const mediums = useOptions('medium', { board: v('board') }, on('medium') && ready('medium'), activeOnly, reloadKey);
  const standards = useOptions('standard', { board: v('board'), ...withMedium }, on('standard') && ready('standard'), activeOnly, reloadKey);
  const subjects = useOptions('subject', { board: v('board'), standard: v('standard'), ...withMedium }, on('subject') && ready('subject'), activeOnly, reloadKey);
  const chapters = useOptions('chapter', { subject: v('subject') }, on('chapter') && ready('chapter'), activeOnly, reloadKey);
  const optsBy = { board: boards, medium: mediums, standard: standards, subject: subjects, chapter: chapters };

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
    // no medium chosen: tell same-named subjects of different mediums apart
    if (level === 'subject' && !v('medium') && o.medium?.name) return `${o.name} · ${o.medium.name}`;
    return o.name;
  };

  return (
    <>
      {shown.map((level) => {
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
                  : optional(level) ? `All ${LABEL[level].toLowerCase()}s` : `Select ${LABEL[level].toLowerCase()}`}
              </option>
              {optsBy[level].map((o) => <option key={o._id} value={o._id}>{labelOf(level, o)}</option>)}
            </select>
          </div>
        );
      })}
    </>
  );
}
