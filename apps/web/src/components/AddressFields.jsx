import { STATE_NAMES } from '@afi/shared';

const CODE_BY_NAME = Object.fromEntries(Object.entries(STATE_NAMES).map(([code, name]) => [name.toLowerCase(), code]));

/**
 * "TX", "tx", or "Texas" → "TX"; anything else → undefined. Safari and some Chrome profiles fill the full state
 * name, so the field can't be limited to two characters.
 */
export function normalizeState(value) {
  const v = String(value ?? '').trim().replace(/\.$/, '');
  if (!v) return undefined;
  if (/^[a-z]{2}$/i.test(v) && STATE_NAMES[v.toUpperCase()]) return v.toUpperCase();
  return CODE_BY_NAME[v.toLowerCase()];
}

/**
 * Reads the fields below from a form. Null when the street line is empty, so the section can stay optional.
 * The address is sent once for lookup and never stored.
 */
export function readAddress(form, fallbackZip) {
  const f = new FormData(form);
  const line1 = String(f.get('address') ?? '').trim();
  if (!line1) return null;
  return {
    line1,
    city: String(f.get('city') ?? '').trim() || undefined,
    state: normalizeState(f.get('state')),
    // AutoFill may supply ZIP+4; the lookup takes the five-digit zip.
    zip: /^\d{5}/.exec(String(f.get('zip') ?? '').trim())?.[0] ?? fallbackZip,
  };
}

/**
 * Street, city, state, and zip inputs that browser AutoFill recognizes in one action.
 *
 * Chrome and Firefox go by the `autocomplete` tokens. Safari relies mostly on each field's `name`, `id`, and label,
 * looking for words like "address", "city", "state", and "zip"; so names are those plain words, and every input
 * has an `id` its label points to. `idPrefix` keeps ids unique when two address forms share a page.
 */
export default function AddressFields({ idPrefix, zip, required = false, autoFocus = false }) {
  const id = (name) => `${idPrefix}-${name}`;
  return (
    <>
      <label htmlFor={id('address')}>
        Street address
        <input
          id={id('address')}
          name="address"
          type="text"
          autoComplete="address-line1"
          maxLength={100}
          required={required}
          autoFocus={autoFocus}
        />
      </label>
      <div className="loc-address-row acct-row">
        <label htmlFor={id('city')}>
          City
          <input id={id('city')} name="city" type="text" autoComplete="address-level2" maxLength={100} />
        </label>
        <label htmlFor={id('state')}>
          State
          <input id={id('state')} name="state" type="text" autoComplete="address-level1" maxLength={30} size={8} />
        </label>
        <label htmlFor={id('zip')}>
          Zip
          <input
            id={id('zip')}
            name="zip"
            type="text"
            autoComplete="postal-code"
            inputMode="numeric"
            pattern="\d{5}(-\d{4})?"
            maxLength={10}
            defaultValue={zip ?? ''}
            required={required}
          />
        </label>
      </div>
    </>
  );
}
