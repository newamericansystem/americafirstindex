import { useEffect } from 'react';
import { Spinner } from './CandidateView';
import './districts.css';

const TYPE_LABEL = {
  sldu: 'State Senate District',
  sldl: 'State House District',
  county: 'County',
  vtd: 'Precinct',
};

/** Explore-map panel for a non-congressional boundary: its name and, for legislative districts, who holds it. */
export default function DistrictPanel({ district, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const legislative = district.type === 'sldu' || district.type === 'sldl';
  return (
    <div className="cv-backdrop" onClick={onClose}>
      <div className="cv-panel" role="dialog" aria-label={district.name ?? district.key} onClick={(e) => e.stopPropagation()}>
        <div className="cv-accent" />
        <button className="cv-close" onClick={onClose} aria-label="Close">&times;</button>
        <div className="cv-body">
          <p className="cv-dist">{TYPE_LABEL[district.type] ?? 'District'} &middot; {district.key}</p>
          <h2 className="cv-name">{district.name ?? district.key}</h2>
          {legislative && (
            <>
              <div className="cv-divider" />
              <p className="cv-leg-title">{district.legislators?.length > 1 ? 'Representatives' : 'Representative'}</p>
              {district.loading ? (
                <div className="cv-leg-loading"><Spinner /> <span>Loading&hellip;</span></div>
              ) : district.legislators?.length ? (
                <ul className="dp-list">
                  {district.legislators.map((l) => (
                    <li key={l.id} className="dp-person">
                      {l.imageUrl && <img src={l.imageUrl} alt="" loading="lazy" />}
                      <div>
                        <strong>{l.name}</strong>
                        {l.party && <span> &middot; {l.party}</span>}
                        <div className="dp-links">
                          {l.phone && <a href={`tel:${l.phone}`}>{l.phone}</a>}
                          {l.websiteUrl && <a href={l.websiteUrl} target="_blank" rel="noopener noreferrer">Website</a>}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="cv-leg-empty">We don&rsquo;t have this district&rsquo;s legislator yet.</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
