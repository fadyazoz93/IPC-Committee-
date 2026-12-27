import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Plus, Users, X } from 'lucide-react';

const OWNER_SPLIT_REGEX = /[،,;؛|\n]+/;
const EMPTY_PLACEHOLDERS = new Set(['—', '-', '–', 'لا يوجد', 'غير محدد']);

/**
 * Parses a stored owner string (single or multi-person separated by Arabic/Latin commas or newlines)
 * into a clean, deduplicated array of individual names/departments.
 */
export function parseOwnersList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of raw.split(OWNER_SPLIT_REGEX)) {
    const cleaned = part.replace(/\s+/g, ' ').trim();
    if (!cleaned || EMPTY_PLACEHOLDERS.has(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }

  return result;
}

/**
 * Joins an array of owner names into the canonical Arabic separator string
 * used across storage, Turso, CSV, and Excel exports.
 */
export function joinOwnersList(owners: string[]): string {
  const seen = new Set<string>();
  const clean: string[] = [];

  for (const raw of owners) {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned || EMPTY_PLACEHOLDERS.has(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(cleaned);
  }

  return clean.join(' ، ');
}

interface OwnerListDisplayProps {
  value: string | null | undefined;
  variant?: 'stacked' | 'tags' | 'inline';
  className?: string;
}

/**
 * Renders single or multiple owners cleanly in tables, cards, and official print layouts.
 */
export const OwnerListDisplay: React.FC<OwnerListDisplayProps> = ({
  value,
  variant = 'stacked',
  className = '',
}) => {
  const owners = useMemo(() => parseOwnersList(value), [value]);

  if (owners.length === 0) {
    return <span className={className}>—</span>;
  }

  if (owners.length === 1) {
    return <span className={className}>{owners[0]}</span>;
  }

  if (variant === 'inline') {
    return <span className={className}>{owners.join(' ، ')}</span>;
  }

  if (variant === 'tags') {
    return (
      <div className={`flex flex-wrap gap-1 ${className}`}>
        {owners.map((owner) => (
          <span
            key={owner}
            className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F0FDFA] text-[#0F766E] border border-[#CCFBF1] text-[11px] font-semibold leading-snug"
          >
            {owner}
          </span>
        ))}
      </div>
    );
  }

  // 'stacked' — crisp multi-line rendering ideal for table columns & A4 official print
  return (
    <div className={`space-y-0.5 ${className}`}>
      {owners.map((owner, index) => (
        <div
          key={owner}
          className={
            index > 0 ? 'pt-0.5 border-t border-slate-200/70 leading-snug' : 'leading-snug'
          }
        >
          {owner}
        </div>
      ))}
    </div>
  );
};

interface MultiOwnerFieldProps {
  id: string;
  label: string;
  value: string;
  memberNames: string[];
  placeholder?: string;
  onChange: (nextValue: string) => void;
}

export const MultiOwnerField: React.FC<MultiOwnerFieldProps> = ({
  id,
  label,
  value,
  memberNames,
  placeholder = 'اكتب اسماً أو جهة واضغط إضافة...',
  onChange,
}) => {
  const [draft, setDraft] = useState('');
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedOwners = useMemo(() => parseOwnersList(value), [value]);
  const selectedKeySet = useMemo(
    () => new Set(selectedOwners.map((item) => item.toLowerCase())),
    [selectedOwners],
  );

  const uniqueMemberNames = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of memberNames) {
      const cleaned = raw.replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(cleaned);
    }
    return list;
  }, [memberNames]);

  const availableMembers = useMemo(
    () => uniqueMemberNames.filter((name) => !selectedKeySet.has(name.toLowerCase())),
    [uniqueMemberNames, selectedKeySet],
  );

  const filteredMembers = useMemo(() => {
    const q = draft.trim().toLowerCase();
    if (!q) return availableMembers;
    return availableMembers.filter((name) => name.toLowerCase().includes(q));
  }, [availableMembers, draft]);

  const addOwners = (rawText: string) => {
    const incoming = parseOwnersList(rawText);
    if (incoming.length === 0) return;
    const next = joinOwnersList([...selectedOwners, ...incoming]);
    onChange(next);
  };

  const handleCommitDraft = () => {
    if (!draft.trim()) return;
    addOwners(draft);
    setDraft('');
  };

  const handleRemoveOwner = (ownerToRemove: string) => {
    const next = joinOwnersList(
      selectedOwners.filter((item) => item.toLowerCase() !== ownerToRemove.toLowerCase()),
    );
    onChange(next);
  };

  const handlePickMember = (memberName: string) => {
    addOwners(memberName);
    setDraft('');
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (draft.trim()) {
        e.preventDefault();
        handleCommitDraft();
      }
      return;
    }

    if (e.key === 'Backspace' && !draft && selectedOwners.length > 0) {
      e.preventDefault();
      handleRemoveOwner(selectedOwners[selectedOwners.length - 1]);
    }
  };

  const showSuggestions =
    (isPickerOpen || draft.trim().length > 0) && filteredMembers.length > 0;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="block text-xs font-semibold text-slate-700">
          {label}
          {selectedOwners.length > 1 && (
            <span className="mr-1.5 font-metric text-[11px] font-bold text-[#0D9488]">
              ({selectedOwners.length} أفراد)
            </span>
          )}
        </label>

        {availableMembers.length > 0 && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setIsPickerOpen((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F766E] hover:text-[#0D9488] transition-colors cursor-pointer"
          >
            <Users className="w-3 h-3" aria-hidden="true" />
            <span>الأعضاء ({availableMembers.length})</span>
            {isPickerOpen ? (
              <ChevronUp className="w-3 h-3" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3 h-3" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      <div className="bg-white border border-[#E2E8F0] rounded-xl p-2 space-y-2 focus-within:ring-2 focus-within:ring-[#0D9488]/20 focus-within:border-[#0D9488] transition-colors">
        {selectedOwners.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="list" aria-label={`المختارون في ${label}`}>
            {selectedOwners.map((owner) => (
              <span
                key={owner}
                role="listitem"
                className="inline-flex items-center gap-1 max-w-full px-2 py-1 rounded-lg bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] text-xs font-semibold"
              >
                <span className="truncate">{owner}</span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleRemoveOwner(owner)}
                  title={`إزالة ${owner}`}
                  aria-label={`إزالة ${owner}`}
                  className="w-4 h-4 rounded-md inline-flex items-center justify-center text-[#0F766E]/70 hover:text-[#EF4444] hover:bg-white/80 transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <input
            ref={inputRef}
            id={id}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleCommitDraft}
            placeholder={
              selectedOwners.length > 0 ? 'أضف فرداً أو جهة أخرى...' : placeholder
            }
            className="flex-1 min-w-0 px-2 py-1 text-sm text-slate-900 bg-transparent focus:outline-none placeholder:text-slate-400"
          />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              handleCommitDraft();
              inputRef.current?.focus();
            }}
            disabled={!draft.trim()}
            title="إضافة الاسم للقائمة"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[#0D9488] text-white hover:bg-[#0F766E] disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>إضافة</span>
          </button>
        </div>

        {showSuggestions && (
          <div className="pt-2 border-t border-[#E2E8F0]">
            <p className="text-[11px] font-medium text-slate-500 mb-1.5">
              اضغط لإضافة عضو مباشرة (يمكن اختيار أكثر من فرد):
            </p>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
              {filteredMembers.map((member) => (
                <button
                  key={member}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handlePickMember(member)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium bg-[#F8FAFC] text-slate-700 border border-[#E2E8F0] hover:bg-[#F0FDFA] hover:text-[#0F766E] hover:border-[#0D9488]/40 transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3 text-[#0D9488] shrink-0" aria-hidden="true" />
                  <span>{member}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
