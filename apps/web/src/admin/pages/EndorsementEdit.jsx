import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { STATE_NAMES } from '@afi/shared';
import { EndorsementCreate, OFFICE_LEVELS, RACE_STATUSES } from '@afi/shared/schemas';
import { api } from '../../lib/api';
import EndorsedView from '../../components/districts/EndorsedView';
import CandidateView from '../../components/districts/CandidateView';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync, useUnsavedChanges } from '../hooks';
import ConfirmDialog, { UnsavedChangesDialog } from '../components/ConfirmDialog';
import FormField from '../components/FormField';
import ImageUpload from '../components/ImageUpload';
import StatusBadge from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import { seatLabel } from './EndorsementsList';

const OFFICE_LABELS = {
  us_house: 'U.S. House',
  us_senate: 'U.S. Senate',
  governor: 'Governor',
  state_senate: 'State Senate',
  state_house: 'State House',
  statewide: 'Other statewide office',
  local: 'Local office',
};
const RACE_LABELS = {
  active: 'Active race',
  won_primary: 'Won primary',
  won_general: 'Won general',
  lost: 'Lost',
  withdrawn: 'Withdrawn',
};
const STATEWIDE = ['us_senate', 'governor', 'statewide'];

const nextEvenYear = () => {
  const y = new Date().getFullYear();
  return String(y % 2 ? y + 1 : y);
};

const EMPTY_FORM = {
  officeLevel: 'us_house',
  state: '',
  districtNum: '',
  district: '',
  electionCycle: nextEvenYear(),
  candidateName: '',
  party: 'Republican',
  roleLabel: 'Candidate for U.S. House',
  bio: '',
  raceStatus: 'active',
  photoAlt: '',
  websiteUrl: '',
  donateUrl: '',
  volunteerUrl: '',
  sortOrder: '0',
};

function fromRecord(e) {
  const house = e.officeLevel === 'us_house';
  return {
    officeLevel: e.officeLevel,
    state: e.state,
    districtNum: house ? e.district ?? '' : '',
    district: house ? '' : e.district ?? '',
    electionCycle: String(e.electionCycle),
    candidateName: e.candidateName,
    party: e.party ?? '',
    roleLabel: e.roleLabel ?? '',
    bio: e.bio ?? '',
    raceStatus: e.raceStatus,
    photoAlt: e.photoAlt ?? '',
    websiteUrl: e.websiteUrl ?? '',
    donateUrl: e.donateUrl ?? '',
    volunteerUrl: e.volunteerUrl ?? '',
    sortOrder: String(e.sortOrder),
  };
}

/** The request body for the form (before the server normalizes it). */
function toPayload(f) {
  const house = f.officeLevel === 'us_house';
  return {
    officeLevel: f.officeLevel,
    state: f.state,
    district: house || STATEWIDE.includes(f.officeLevel) ? null : f.district,
    distKey: house && f.state && f.districtNum ? `${f.state}-${f.districtNum}` : null,
    electionCycle: f.electionCycle,
    candidateName: f.candidateName,
    party: f.party,
    roleLabel: f.roleLabel,
    bio: f.bio,
    raceStatus: f.raceStatus,
    photoAlt: f.photoAlt,
    websiteUrl: f.websiteUrl,
    donateUrl: f.donateUrl,
    volunteerUrl: f.volunteerUrl,
    sortOrder: f.sortOrder,
  };
}

function validate(form) {
  const result = EndorsementCreate.safeParse(toPayload(form));
  if (result.success) return {};
  const errors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] === 'distKey' ? 'districtNum' : String(issue.path[0] ?? 'form');
    errors[field] ??= issue.message;
  }
  return errors;
}

const uiStatus = (s) => (s === 'active' ? 'active' : s === 'won_primary' || s === 'won_general' ? 'won' : null);

/**
 * The loaded state legislative districts for a State Senate / State House endorsement, `[{ key, code, name }]`, so
 * the district typed matches what the landing page shows (`/v1/my-district` matches the code or the key).
 */
function useLegislativeDistricts(officeLevel, state) {
  const type = officeLevel === 'state_senate' ? 'sldu' : officeLevel === 'state_house' ? 'sldl' : null;
  const [list, setList] = useState(null);
  useEffect(() => {
    setList(null);
    if (!type || !state) return;
    let active = true;
    api(`/v1/boundaries?type=${type}&state=${encodeURIComponent(state)}`).then(
      (r) => active && setList(r.boundaries),
      () => active && setList([]),
    );
    return () => {
      active = false;
    };
  }, [type, state]);
  return list;
}

/** House districts on the public map, by state: { TX: [1, 2, ...] }. */
function useMapDistricts() {
  const [byState, setByState] = useState(null);
  useEffect(() => {
    api('/v1/boundaries?type=cd')
      .then(({ boundaries }) => {
        const map = {};
        for (const b of boundaries) (map[b.state] ??= []).push(Number(b.code));
        for (const list of Object.values(map)) list.sort((a, b) => a - b);
        setByState(map);
      })
      .catch(() => setByState({}));
  }, []);
  return byState;
}

/** The seat's current House member, read-only: null when vacant, undefined while loading. */
function useIncumbent(distKey, record) {
  const [state, setState] = useState({ key: null, member: undefined });
  const known = record && record.distKey === distKey ? record.incumbent : undefined;

  useEffect(() => {
    if (!distKey || known !== undefined) return undefined;
    let active = true;
    setState({ key: distKey, member: undefined });
    api(`/v1/members/by-district/${encodeURIComponent(distKey)}`)
      .then((m) => ({ bioguideId: m.bioguideId, name: m.name, party: m.party, imageUrl: m.imageUrl }))
      .catch((err) => (err.status === 404 ? null : undefined))
      .then((member) => active && setState({ key: distKey, member }));
    return () => {
      active = false;
    };
  }, [distKey, known]);

  if (!distKey) return null;
  if (known !== undefined) return known;
  return state.key === distKey ? state.member : undefined;
}

export default function EndorsementEdit() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const isNew = !id;

  const { data: loaded, error: loadError, loading, reload } = useAsync(
    () => (id ? adminApi(`/endorsements/${id}`) : Promise.resolve(null)),
    [id],
  );
  const [record, setRecord] = useState(null);
  const [saved, setSaved] = useState(EMPTY_FORM);
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(null);
  const [confirm, setConfirm] = useState(null); // 'publish' | 'unpublish' | 'archive'
  const [goTo, setGoTo] = useState(null);

  useEffect(() => {
    if (!loaded) return;
    setRecord(loaded);
    setSaved(fromRecord(loaded));
    setForm(fromRecord(loaded));
    setConflict(null);
  }, [loaded]);

  const payload = useMemo(() => toPayload(form), [form]);
  const savedPayload = useMemo(() => toPayload(saved), [saved]);
  const changed = Object.keys(payload).filter((k) => payload[k] !== savedPayload[k]);
  const dirty = changed.length > 0;
  const blocker = useUnsavedChanges(dirty);

  // Navigate only after the saved state has rendered, so the unsaved-changes guard sees a clean form.
  useEffect(() => {
    if (goTo) navigate(goTo, { replace: true });
  }, [goTo, navigate]);

  const districts = useMapDistricts();
  const legDistricts = useLegislativeDistricts(form.officeLevel, form.state);
  const house = form.officeLevel === 'us_house';
  const stateDistricts = districts?.[form.state] ?? [];
  const incumbent = useIncumbent(house ? payload.distKey : null, record);

  function set(field, value) {
    setForm((f) => {
      const next = { ...f, [field]: value };
      if (field === 'state' && house && !(districts?.[value] ?? []).includes(Number(f.districtNum))) {
        next.districtNum = districts?.[value]?.length === 1 ? String(districts[value][0]) : '';
      }
      return next;
    });
    setErrors((e) => ({ ...e, [field]: undefined, form: undefined }));
  }

  function accept(endorsement) {
    const next = { ...endorsement, incumbent: endorsement.incumbent ?? (endorsement.distKey === record?.distKey ? record?.incumbent : undefined) };
    setRecord(next);
    setSaved(fromRecord(next));
    setForm(fromRecord(next));
  }

  /** Saves pending changes; resolves to the saved record, or null when validation or the request failed. */
  async function save() {
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) {
      toast('Fix the highlighted fields first.', 'error');
      return null;
    }
    setBusy(true);
    try {
      if (isNew) {
        const created = await adminApi('/endorsements', { method: 'POST', body: payload });
        accept(created);
        toast('Draft created.');
        setGoTo(`/admin/endorsements/${created.id}`);
        return created;
      }
      if (!dirty) return record;
      const body = Object.fromEntries(changed.map((k) => [k, payload[k]]));
      // The seat is resolved from all three, so send them together.
      if (changed.some((k) => ['officeLevel', 'state', 'district', 'distKey'].includes(k))) {
        Object.assign(body, { officeLevel: payload.officeLevel, state: payload.state, district: payload.district, distKey: payload.distKey });
      }
      const updated = await adminApi(`/endorsements/${id}`, { method: 'PATCH', body: { ...body, updatedAt: record.updatedAt } });
      accept(updated);
      toast(record.status === 'published' ? 'Saved. The public site updates within 5 minutes.' : 'Draft saved.');
      return updated;
    } catch (err) {
      if (err.status === 409 && err.code === 'conflict' && err.message.startsWith('Someone else')) setConflict(err.message);
      else if (err.code === 'validation_error') setErrors({ form: 'The server rejected some fields. Check them and try again.' });
      else toast(err.message, 'error');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function runAction(action) {
    setBusy(true);
    try {
      if (action === 'publish' && dirty && !(await save())) return;
      setBusy(true);
      const { endorsement, warnings } = await adminApi(`/endorsements/${id}/${action}`, { method: 'POST' });
      accept(endorsement);
      const done = { publish: 'Published. It appears on the public map within 5 minutes.', unpublish: 'Unpublished; it is a draft again.', archive: 'Archived.' };
      toast(done[action]);
      for (const w of warnings) toast(w, 'warning');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  async function uploadPhoto(file) {
    const formData = new FormData();
    formData.append('file', file);
    const updated = await adminApi(`/endorsements/${id}/photo`, { method: 'POST', form: formData });
    // Keep unsaved edits; only the photo and the concurrency token change.
    setRecord((r) => ({ ...r, ...updated, incumbent: r.incumbent }));
    toast('Photo uploaded.');
  }

  if (loading && !isNew) return <p className="adm-muted">Loading…</p>;
  if (loadError) {
    return (
      <>
        <p className="adm-error">{loadError.status === 404 ? 'This endorsement does not exist.' : loadError.message}</p>
        <Link to="/admin/endorsements">&larr; All endorsements</Link>
      </>
    );
  }

  const status = record?.status ?? 'draft';
  const card = {
    name: form.candidateName || 'Candidate name',
    state: form.state,
    district: house ? form.districtNum || null : STATEWIDE.includes(form.officeLevel) ? null : form.district || null,
    party: form.party,
    role: form.roleLabel,
    bio: form.bio,
    status: uiStatus(form.raceStatus),
    imageUrl: record?.imageUrl ?? null,
    photoAlt: form.photoAlt,
    bioguideId: incumbent?.bioguideId ?? null,
  };
  const incumbentCard = incumbent && { ...incumbent, state: form.state, district: form.districtNum };

  return (
    <>
      <header className="adm-page-head">
        <div>
          <Link to="/admin/endorsements" className="adm-back">&larr; All endorsements</Link>
          <h1>{isNew ? 'New endorsement' : record?.candidateName}</h1>
          {!isNew && record && (
            <p className="adm-muted">
              <StatusBadge status={status} /> {seatLabel(record)} · {record.electionCycle} · Updated {formatDateTime(record.updatedAt)}
              {record.updatedBy ? ` by ${record.updatedBy}` : ''}
            </p>
          )}
        </div>
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={save} disabled={busy || (!isNew && !dirty)}>
            {isNew ? 'Save draft' : status === 'published' ? 'Save changes' : 'Save draft'}
          </button>
          {!isNew && status !== 'published' && (
            <button type="button" className="adm-btn adm-btn-primary" onClick={() => setConfirm('publish')} disabled={busy}>Publish</button>
          )}
          {!isNew && status === 'published' && (
            <button type="button" className="adm-btn" onClick={() => setConfirm('unpublish')} disabled={busy}>Unpublish</button>
          )}
          {!isNew && status !== 'archived' && (
            <button type="button" className="adm-btn adm-btn-danger" onClick={() => setConfirm('archive')} disabled={busy}>Archive</button>
          )}
        </div>
      </header>

      {conflict && (
        <div className="adm-banner adm-banner-error" role="alert">
          <p>{conflict}</p>
          <button type="button" className="adm-btn" onClick={reload}>Discard my changes and reload</button>
        </div>
      )}
      {errors.form && <p className="adm-error">{errors.form}</p>}

      <div className="adm-edit">
        <form className="adm-form" onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
          <fieldset>
            <legend>Race</legend>
            <FormField id="officeLevel" label="Office" error={errors.officeLevel}>
              <select id="officeLevel" value={form.officeLevel} onChange={(e) => set('officeLevel', e.target.value)}>
                {OFFICE_LEVELS.map((o) => <option key={o} value={o}>{OFFICE_LABELS[o]}</option>)}
              </select>
            </FormField>
            <FormField id="state" label="State" error={errors.state}>
              <select id="state" value={form.state} onChange={(e) => set('state', e.target.value)}>
                <option value="">Choose a state</option>
                {Object.entries(STATE_NAMES).sort((a, b) => a[1].localeCompare(b[1])).map(([abbr, name]) => (
                  <option key={abbr} value={abbr}>{name}</option>
                ))}
              </select>
            </FormField>
            {house ? (
              <FormField
                id="districtNum"
                label="District"
                error={errors.districtNum}
                hint={form.state && districts && stateDistricts.length === 0 ? 'This state has no districts on the map yet.' : undefined}
              >
                <select
                  id="districtNum"
                  value={form.districtNum}
                  onChange={(e) => set('districtNum', e.target.value)}
                  disabled={!form.state || !districts || stateDistricts.length === 0}
                >
                  <option value="">{districts ? 'Choose a district' : 'Loading map…'}</option>
                  {stateDistricts.map((d) => (
                    <option key={d} value={String(d)}>{stateDistricts.length === 1 ? 'At-large' : d}</option>
                  ))}
                </select>
              </FormField>
            ) : (
              !STATEWIDE.includes(form.officeLevel) && (
                <FormField
                  id="district"
                  label="District"
                  hint={legDistricts?.length ? 'Pick from the list or type the district, e.g. 121' : 'Optional, e.g. 121'}
                  error={errors.district}
                >
                  <input
                    id="district"
                    value={form.district}
                    onChange={(e) => set('district', e.target.value)}
                    maxLength={20}
                    list={legDistricts?.length ? 'leg-districts' : undefined}
                  />
                  {legDistricts?.length > 0 && (
                    <datalist id="leg-districts">
                      {legDistricts.map((d) => (
                        <option key={d.key} value={d.code}>{d.name}</option>
                      ))}
                    </datalist>
                  )}
                </FormField>
              )
            )}
            <FormField id="electionCycle" label="Election cycle" error={errors.electionCycle}>
              <input id="electionCycle" type="number" min="2000" max="2100" value={form.electionCycle} onChange={(e) => set('electionCycle', e.target.value)} />
            </FormField>
            <FormField id="raceStatus" label="Race status" error={errors.raceStatus}>
              <select id="raceStatus" value={form.raceStatus} onChange={(e) => set('raceStatus', e.target.value)}>
                {RACE_STATUSES.map((s) => <option key={s} value={s}>{RACE_LABELS[s]}</option>)}
              </select>
            </FormField>
            {house && (
              <div className="adm-field adm-field-wide">
                <span className="adm-label">Current representative</span>
                <div className="adm-incumbent">
                  {!payload.distKey ? (
                    <span className="adm-muted">Choose a district to see who holds the seat.</span>
                  ) : incumbent === undefined ? (
                    <span className="adm-muted">Loading…</span>
                  ) : incumbent === null ? (
                    <span>Vacant seat</span>
                  ) : (
                    <>
                      {incumbent.imageUrl && <img src={incumbent.imageUrl} alt="" />}
                      <span>
                        <strong>{incumbent.name}</strong>
                        {incumbent.party ? ` · ${incumbent.party}` : ''}
                      </span>
                    </>
                  )}
                </div>
                <p className="adm-field-hint">Comes from Congress.gov data and follows the seat automatically; it can&rsquo;t be edited here.</p>
              </div>
            )}
          </fieldset>

          <fieldset>
            <legend>Candidate</legend>
            <FormField id="candidateName" label="Name" error={errors.candidateName}>
              <input id="candidateName" value={form.candidateName} onChange={(e) => set('candidateName', e.target.value)} maxLength={200} />
            </FormField>
            <FormField id="party" label="Party" error={errors.party}>
              <input id="party" value={form.party} onChange={(e) => set('party', e.target.value)} maxLength={100} />
            </FormField>
            <FormField id="roleLabel" label="Role label" hint='Shown under the photo, e.g. "Candidate for U.S. House"' error={errors.roleLabel}>
              <input id="roleLabel" value={form.roleLabel} onChange={(e) => set('roleLabel', e.target.value)} maxLength={200} />
            </FormField>
            <FormField id="bio" label="Bio" wide error={errors.bio} hint={`${form.bio.length}/5000`}>
              <textarea id="bio" rows={6} value={form.bio} onChange={(e) => set('bio', e.target.value)} maxLength={5000} />
            </FormField>
            <div className="adm-field adm-field-wide">
              <span className="adm-label">Photo</span>
              <ImageUpload
                currentUrl={record?.imageUrl}
                alt={form.photoAlt}
                onUpload={uploadPhoto}
                disabled={isNew}
                disabledHint="Save the draft first, then upload a photo."
              />
            </div>
            <FormField id="photoAlt" label="Photo description" hint="For screen readers; defaults to the name" error={errors.photoAlt}>
              <input id="photoAlt" value={form.photoAlt} onChange={(e) => set('photoAlt', e.target.value)} maxLength={300} />
            </FormField>
          </fieldset>

          <fieldset>
            <legend>Links and order</legend>
            {['websiteUrl', 'donateUrl', 'volunteerUrl'].map((field) => (
              <FormField key={field} id={field} label={{ websiteUrl: 'Website', donateUrl: 'Donate link', volunteerUrl: 'Volunteer link' }[field]} error={errors[field]}>
                <input id={field} type="url" placeholder="https://" value={form[field]} onChange={(e) => set(field, e.target.value)} />
              </FormField>
            ))}
            <FormField id="sortOrder" label="Sort order" hint="Lower numbers appear first in the carousel" error={errors.sortOrder}>
              <input id="sortOrder" type="number" value={form.sortOrder} onChange={(e) => set('sortOrder', e.target.value)} />
            </FormField>
          </fieldset>
        </form>

        <aside className="adm-preview" aria-label="Preview">
          <p className="adm-eyebrow">Preview</p>
          {house ? (
            <EndorsedView
              endorsed={card}
              incumbent={incumbentCard}
              loadingIncumbent={incumbent === undefined && !!payload.distKey}
              legislation={[]}
              loadingLegislation={false}
              onClose={() => {}}
            />
          ) : (
            <CandidateView card={card} loading={false} legislation={[]} loadingLegislation={false} onClose={() => {}} />
          )}
        </aside>
      </div>

      {confirm && (
        <ConfirmDialog
          title={{ publish: 'Publish this endorsement?', unpublish: 'Unpublish this endorsement?', archive: 'Archive this endorsement?' }[confirm]}
          confirmLabel={{ publish: 'Publish', unpublish: 'Unpublish', archive: 'Archive' }[confirm]}
          danger={confirm === 'archive'}
          busy={busy}
          onConfirm={() => runAction(confirm)}
          onCancel={() => setConfirm(null)}
        >
          {confirm === 'publish' && (
            <p>
              {dirty ? 'Your unsaved changes will be saved first. ' : ''}
              It will appear on the public map and carousel within 5 minutes.
              {!record?.photoPath && ' It has no photo yet.'}
            </p>
          )}
          {confirm === 'unpublish' && <p>It will disappear from the public site within 5 minutes and become a draft.</p>}
          {confirm === 'archive' && <p>Archived endorsements are hidden from the site and kept for the record. Nothing is deleted.</p>}
        </ConfirmDialog>
      )}
      <UnsavedChangesDialog blocker={blocker} />
    </>
  );
}
