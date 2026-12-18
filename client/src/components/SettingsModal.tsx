import { useEffect, useState } from 'react';
import type { DashboardSettings } from '@jobhunt/shared';
import { useSettings } from '../hooks/useSettings.js';

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Modal for editing target companies / keywords / locations as comma lists. */
export function SettingsModal({ open, onClose }: Props) {
  const { settings, save } = useSettings();
  const [draft, setDraft] = useState<DashboardSettings>({
    targetCompanies: [],
    keywords: [],
    locations: [],
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings) {
      setDraft({
        targetCompanies: settings.targetCompanies,
        keywords: settings.keywords,
        locations: settings.locations,
      });
    }
  }, [settings]);

  if (!open) return null;

  const toggleLocation = (loc: string) => {
    const has = draft.locations.includes(loc);
    setDraft({
      ...draft,
      locations: has
        ? draft.locations.filter((x) => x !== loc)
        : [...draft.locations, loc],
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await save(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-lg border border-hairline-strong bg-surface p-6 shadow-2xl">
        <h2 className="mb-4 text-base font-semibold">Dashboard Settings</h2>

        <label className="eyebrow mb-1 block">Target Companies</label>
        <input
          className="input mb-4"
          value={draft.targetCompanies.join(', ')}
          onChange={(e) => setDraft({ ...draft, targetCompanies: splitList(e.target.value) })}
          placeholder="Stripe, Slack, OpenAI, Smartsheet, Redfin"
        />

        <label className="eyebrow mb-1 block">Keywords</label>
        <input
          className="input mb-4"
          value={draft.keywords.join(', ')}
          onChange={(e) => setDraft({ ...draft, keywords: splitList(e.target.value) })}
          placeholder="React, Node, TypeScript"
        />

        <label className="eyebrow mb-1 block">Locations</label>
        <div className="mb-6 flex flex-wrap gap-2">
          {LOCATION_OPTIONS.map((loc) => {
            const active = draft.locations.includes(loc);
            return (
              <PillToggle
                key={loc}
                label={loc}
                active={active}
                onClick={() => toggleLocation(loc)}
              />
            );
          })}
        </div>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Fixed vocabulary of selectable locations. */
const LOCATION_OPTIONS = ['Seattle', 'Portland', 'Bay Area', 'Remote'] as const;

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function PillToggle({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`chip cursor-pointer font-mono transition-colors motion-reduce:transition-none ${
        active
          ? 'border-accent bg-accent-tint text-accent'
          : 'border-hairline-strong text-ink-dim hover:border-hairline-hot'
      }`}
    >
      {label}
    </button>
  );
}
