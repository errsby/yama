import React, { useState, useEffect, useMemo } from 'react';
import type { LibraryNode } from '../types';
import { SYSTEM_FOLDER_ID, SYSTEM_FOLDER_NAME, isRecentlyPlayedNodeId } from '../types';
import { updateNode, deleteNode } from '../api';
import { folderArtUrl } from './CoverArt';
import { CrateArtPicker } from './CrateArtPicker';
import { confirmDialog } from './AppDialog';
import { FolderPickerDropdown } from './FolderPickerDropdown';
import { FolderEdit, X } from 'lucide-react';

interface Props {
  node: LibraryNode | null;
  isOpen: boolean;
  onClose: () => void;
  allTreeNodes: LibraryNode[];
  onUpdated: (newActiveId?: string) => void;
  /** User-created categories (there are no built-in defaults). */
  availableCategories?: string[];
}

export const NodeEditModal: React.FC<Props> = ({
  node,
  isOpen,
  onClose,
  allTreeNodes,
  availableCategories,
  onUpdated,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [parentId, setParentId] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSystem = node?.id === SYSTEM_FOLDER_ID;
  const isRecentlyPlayed = isRecentlyPlayedNodeId(node?.id);
  const isLockedSystem = isSystem || isRecentlyPlayed;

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
    if (node) {
      setName(node.name);
      setCategory(node.category || '');
      setParentId(node.parent_id || null);
      setCoverUrl(node.type === 'Folder' ? folderArtUrl(node) : node.cover_url || '');
      setError(null);
    }
  }, [node]);

  if (!isOpen || !node) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Folder name cannot be empty');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updateNode(node.id, {
        name: isSystem ? SYSTEM_FOLDER_NAME : name.trim(),
        type: node.type,
        parent_id: isLockedSystem ? null : (parentId || null),
        cover_url: isLockedSystem ? undefined : coverUrl,
        category: isLockedSystem ? (null as any) : (category.trim() || null as any),
      });
      onUpdated(node.id);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to update folder');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (isSystem) {
      setError('Cannot delete inremovable System folder');
      return;
    }
    if (isRecentlyPlayed) {
      setError('Cannot delete inremovable Recently Played system folder');
      return;
    }

    const confirmed = await confirmDialog({
      title: `Delete "${node.name}"?`,
      message: 'Child folders and tracks inside will be deleted too.',
      confirmLabel: 'Delete folder',
      danger: true,
    });
    if (!confirmed) return;

    setSaving(true);
    setError(null);
    try {
      await deleteNode(node.id);
      onUpdated(node.parent_id || undefined);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete folder');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        className="ov on node-edit-modal-overlay"
        onClick={onClose}
        style={{ zIndex: 10000 }}
      />
      <div
        className="dlg on node-edit-modal-dialog"
        role="dialog"
        aria-label="Edit Folder"
        style={{ zIndex: 10001 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FolderEdit size={18} style={{ color: '#818cf8' }} />
            <h2 className="dlg-title">Edit Folder / Crate</h2>
          </div>
          <button type="button" className="dlg-close" onClick={onClose} aria-label="Close" title="Close">
            <X size={14} />
          </button>
        </div>

        {error && <div style={{ color: '#f87171', marginBottom: 12, fontSize: 12 }}>{error}</div>}

        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Folder Name */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
            Folder Name {isSystem && <span style={{ color: '#38bdf8', fontSize: 10 }}>(Locked for System folder)</span>}
            <input
              type="text"
              value={isSystem ? SYSTEM_FOLDER_NAME : name}
              onChange={e => !isSystem && setName(e.target.value)}
              disabled={isSystem}
              autoFocus={!isSystem}
            />
          </label>

          {/* Category Input (Sections folder in library drawer & selectors) */}
          {!isLockedSystem && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: 'var(--mu)' }}>Category (sections folder in library drawer &amp; selectors)</span>
                {category && (
                  <button
                    type="button"
                    onClick={() => setCategory('')}
                    style={{ background: 'transparent', border: 'none', color: '#f87171', fontSize: 10, cursor: 'pointer', padding: 0 }}
                  >
                    Clear Category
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
          )}

          {!isLockedSystem &&
            (node.type === 'Folder' ? (
              <CrateArtPicker
                name={name}
                value={coverUrl}
                onChange={setCoverUrl}
                original={folderArtUrl(node)}
              />
            ) : (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
                Artwork URL
                <input type="url" value={coverUrl} onChange={e => setCoverUrl(e.target.value)} />
              </label>
            ))}

          {/* Custom Parent Folder Picker Submenu (Excluding self and descendants) */}
          {isLockedSystem ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--mu)' }}>Parent Folder</span>
              <div style={{ fontSize: 12, color: '#38bdf8', padding: '6px 10px', background: 'rgba(56, 189, 248, 0.08)', borderRadius: 5, border: '1px solid rgba(56, 189, 248, 0.2)' }}>
                Root Library (Locked for {isSystem ? 'System' : 'Recently Played'} folder)
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--mu)' }}>Parent Folder</span>
              <FolderPickerDropdown
                selectedFolderId={parentId}
                onSelectFolder={setParentId}
                allTreeNodes={allTreeNodes}
                excludeNodeId={node.id}
                allowRoot={true}
                placeholder="Select parent folder..."
              />
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
            {!isLockedSystem ? (
              <button
                type="button"
                className="danger"
                disabled={saving}
                onClick={handleDelete}
              >
                Delete Folder
              </button>
            ) : (
              <div style={{ fontSize: 11, color: '#71717a' }}>
                Inremovable System Folder
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={onClose} disabled={saving}>
                Cancel
              </button>
              <button type="submit" className="p" disabled={saving}>
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </>
  );
};
