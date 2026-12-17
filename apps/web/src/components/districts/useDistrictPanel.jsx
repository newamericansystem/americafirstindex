import { useRef, useState } from 'react';
import { api } from '../../lib/api';
import { fetchMemberByBioguideId, fetchMemberByDistrict, fetchSponsoredLegislation } from '../../data/congress';
import CandidateView from './CandidateView';
import DistrictPanel from './DistrictPanel';
import EndorsedView from './EndorsedView';

/**
 * The Explore map's panels, as the legacy map had them: a congressional district opens the member panel
 * (`CandidateView`), or the endorsed panel (`EndorsedView`) when we endorse a candidate there; other boundaries
 * open `DistrictPanel`. Later requests win over slower earlier ones.
 */
export function useDistrictPanel({ endorsedByKey }) {
  const [activeCard, setActiveCard] = useState(null);
  const [endorsedView, setEndorsedView] = useState(null);
  const [other, setOther] = useState(null);
  const [openCd, setOpenCd] = useState(null);
  const [legislation, setLegislation] = useState([]);
  const [loadingCard, setLoadingCard] = useState(false);
  const [loadingLeg, setLoadingLeg] = useState(false);
  const seq = useRef(0);

  function reset() {
    seq.current++;
    setActiveCard(null);
    setEndorsedView(null);
    setOther(null);
    setOpenCd(null);
    setLegislation([]);
    setLoadingLeg(false);
    return seq.current;
  }

  function showMember(request, mine) {
    setLoadingCard(true);
    request
      .then((member) => {
        if (mine !== seq.current) return;
        setActiveCard(member);
        setLoadingCard(false);
        if (!member?.bioguideId) return;
        setLoadingLeg(true);
        fetchSponsoredLegislation(member.bioguideId)
          .then((bills) => mine === seq.current && setLegislation(bills))
          .catch(() => {})
          .finally(() => mine === seq.current && setLoadingLeg(false));
      })
      .catch(() => mine === seq.current && setLoadingCard(false));
  }

  /** An endorsed-race card (carousel). */
  function openCard(card) {
    const mine = reset();
    setEndorsedView(card);
    if (card.bioguideId) showMember(fetchMemberByBioguideId(card.bioguideId, card.distKey), mine);
    else setLoadingCard(false);
  }

  /** A congressional district by key, e.g. "TX-23". */
  function openDistrict(distKey) {
    const card = endorsedByKey.get(distKey);
    if (card) return openCard(card);
    const mine = reset();
    setOpenCd(distKey);
    const [state, district] = distKey.split('-');
    showMember(fetchMemberByDistrict(state, district), mine);
  }

  /** Any other boundary: `{ type, key, name }`. */
  function openOther(d) {
    const mine = reset();
    setLoadingCard(false);
    const legislative = d.type === 'sldu' || d.type === 'sldl';
    setOther({ ...d, loading: legislative, legislators: [] });
    const name = d.name
      ? Promise.resolve(d.name)
      : api(`/v1/boundaries/${d.type}/${encodeURIComponent(d.key)}`).then((b) => b.name, () => d.key);
    const people = legislative
      ? api(`/v1/state-legislators?district=${encodeURIComponent(d.key)}`).then((r) => r.legislators, () => [])
      : Promise.resolve([]);
    Promise.all([name, people]).then(([n, legislators]) => {
      if (mine === seq.current) setOther({ ...d, name: n, legislators, loading: false });
    });
  }

  function open(type, key, name) {
    if (type === 'cd') openDistrict(key);
    else openOther({ type, key, name });
  }

  const close = () => {
    reset();
    setLoadingCard(false);
  };

  let panel = null;
  if (endorsedView) {
    panel = (
      <EndorsedView
        endorsed={endorsedView}
        incumbent={activeCard}
        loadingIncumbent={loadingCard}
        legislation={legislation}
        loadingLegislation={loadingLeg}
        onClose={close}
      />
    );
  } else if (loadingCard || activeCard || openCd) {
    panel = (
      <CandidateView
        card={activeCard}
        emptyText={openCd ? `No current member found for ${openCd}. The seat may be vacant.` : null}
        loading={loadingCard}
        legislation={legislation}
        loadingLegislation={loadingLeg}
        onClose={close}
      />
    );
  } else if (other) {
    panel = <DistrictPanel district={other} onClose={close} />;
  }

  return { panel, open, openCard, close, activeKey: (endorsedView ?? activeCard)?.distKey ?? openCd ?? null };
}
