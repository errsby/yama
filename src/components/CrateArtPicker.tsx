import React from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import { newCrateArtUrl } from '../services/crateArt';
import { CoverArt } from './CoverArt';

interface Props {
  name: string;
  /** Crate-art URL that will be saved with the folder. */
  value: string;
  onChange: (url: string) => void;
  /** The thumbnail the folder already has, if any: offers a way back after shuffling. */
  original?: string;
}

/** Thumbnail preview with a shuffle button. Whatever is shown is saved as the folder's own URL. */
export const CrateArtPicker: React.FC<Props> = ({ name, value, onChange, original }) => (
  <div className="crate-art-picker">
    <CoverArt src={value} alt={name || 'Folder'} size={52} type="folder" seed={name} rounded={6} />
    <div className="crate-art-picker-meta">
      <span className="crate-art-picker-title">Thumbnail</span>
      <span className="crate-art-picker-hint">Saved with the folder, also when you rename it</span>
    </div>
    {original && original !== value && (
      <button type="button" title="Back to the current thumbnail" onClick={() => onChange(original)}>
        <RotateCcw size={12} />
        <span>Undo</span>
      </button>
    )}
    <button type="button" title="Generate a different thumbnail" onClick={() => onChange(newCrateArtUrl(name))}>
      <Shuffle size={12} />
      <span>Shuffle</span>
    </button>
  </div>
);
