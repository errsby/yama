import React, { useState, useEffect, useMemo } from 'react';
import type { LibraryNode } from '../types';
import { createNode } from '../api';
import { CrateArtPicker } from './CrateArtPicker';
import { newCrateArtUrl } from '../services/crateArt';
import { FolderPickerDropdown } from './FolderPickerDropdown';
import { FolderPlus, X } from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  currentNode: LibraryNode | null;
  allTreeNodes: LibraryNode[];
  onCreated: (newNodeId: string) => void;
  initialCategory?: string;
  /** User-created categories (there are no built-in defaults). */
  availableCategories?: string[];
}

export const NewContainerModal: React.FC<Props> = ({
  isOpen,
  onClose,
  currentNode,
  allTreeNodes,
  availableCategories,
  onCreated,
  initialCategory,
}) => {
  const [parentId, setParentId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const existingCategories = useMemo(() => {
    const set = new Set<string>(availableCategories || []);
    const collect = (nodes: LibraryNode[]) => {
      for (const n of nodes) {
        if (n.category && n.category.trim()) set.add(n.category.trim());
        if (n.children) collect(n.children);
      }
    };
    collect(allTreeNodes);
    return Array.from(set);
  }, [allTreeNodes, availableCategories]);

  useEffect(() => {
    if (isOpen) {
      setParentId(currentNode?.id || null);
      setName('');
      setCategory(initialCategory || currentNode?.category || '');
      setCoverUrl(newCrateArtUrl(''));
      setError(null);
    }
  }, [isOpen, currentNode, initialCategory]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Folder name cannot be empty');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await createNode({
        parent_id: parentId || null,
        type: 'Folder',
        name: name.trim(),
        cover_url: coverUrl,
        category: category.trim() || undefined,
      });
      onCreated(res.id);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to create folder');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="ov on" onClick={onClose} />
      <div className="dlg on" role="dialog" aria-label="Create New Folder">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FolderPlus size={18} style={{ color: '#38bdf8' }} />
            <h2 className="dlg-title">New Folder / Crate</h2>
          </div>
          <button type="button" className="dlg-close" onClick={onClose} aria-label="Close" title="Close">
            <X size={14} />
          </button>
        </div>

        {error && <div style={{ color: '#f87171', marginBottom: 12, fontSize: 12 }}>{error}</div>}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Folder Name first so live thumbnail responds immediately to typing */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
            Folder Name
            <input
              type="text"
              placeholder="e.g. Ambient &amp; Drone, Warp Records, Favorites..."
              value={name}
              onChange={e => setName(e.target.value)}
              autoFocus
            />
          </label>

          <CrateArtPicker name={name} value={coverUrl} onChange={setCoverUrl} />

          {/* Category Input (Sections folder in library drawer & selectors) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: 'var(--mu)' }}>Category (sections folder in library drawer &amp; selectors)</span>
              {category && (
                <button
                  type="button"
                  onClick={() => setCategory('')}
                  style={{ background: 'transparent', border: 'none', color: '#f87171', fontSize: 10, cursor: 'pointer', padding: 0 }}
                >
                  Clear
                </button>
              )}
            </div>
            <input
              type="text"
              placeholder="Category name (optional)"
              value={category}
              onChange={e => setCategory(e.target.value)}
            />
            {existingCategories.length > 0 && (
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
                {existingCategories.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    style={{
                      fontSize: 10,
                      padding: '2px 7px',
                      borderRadius: 4,
                      border: '1px solid',
                      borderColor: category === cat ? 'rgba(56, 189, 248, 0.4)' : 'rgba(255, 255, 255, 0.1)',
                      background: category === cat ? 'rgba(56, 189, 248, 0.15)' : 'rgba(255, 255, 255, 0.04)',
                      color: category === cat ? '#38bdf8' : 'var(--mu)',
                      cursor: 'pointer',
                    }}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Custom Parent Folder Picker Submenu */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: 'var(--mu)' }}>Parent Folder</span>
            <FolderPickerDropdown
              selectedFolderId={parentId}
              onSelectFolder={setParentId}
              allTreeNodes={allTreeNodes}
              allowRoot={true}
              placeholder="Select parent folder..."
            />
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="p" disabled={saving}>
              {saving ? 'Creating...' : 'Create Folder'}
            </button>
          </div>
        </form>
      </div>
    </>
  );
};
