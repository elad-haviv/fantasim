import { SKY_LIMITS, climateInputs, sunWarmth, withSky, type Body, type SkyFacts } from '@fantasim/core';
import { NumberField, Section, Slider } from './controls';

const n = (v: number) => v.toLocaleString('en', { maximumFractionDigits: 1 });
const days = (v: number) => `${n(v)} ${v === 1 ? 'day' : 'days'}`;
const hours = (v: number) => `${n(v)} ${v === 1 ? 'hour' : 'hours'}`;

/** The sky settings of the open body and the card worked out from them. */
export function SkySection(props: {
  body: Body;
  parentName: string;
  facts: SkyFacts;
  onChange: (body: Body, tag?: string) => void;
  onUniverse: () => void;
}) {
  const { body: b, facts: f } = props;
  const moon = b.kind === 'moon';
  const set = (patch: Parameters<typeof withSky>[1], tag: string) => props.onChange(withSky(b, patch), 'sky-' + tag);
  const warm = Math.round(sunWarmth(b.sky.sun) * 66);
  const climate = climateInputs(b);
  return (
    <Section title="Sky and calendar">
      <NumberField
        label="Day length" unit="hours" value={b.sky.dayHours} min={SKY_LIMITS.dayHours[0]} max={SKY_LIMITS.dayHours[1]} step={0.5}
        hint="Hours from one sunrise to the next. Long days and nights dry the high inland and are hard on the land; a fast spin makes more, narrower belts of rain and dry" onChange={(v) => set({ dayHours: v }, 'day')}
      />
      {moon ? (
        <NumberField
          label="Orbit" unit="days" value={b.orbitDays} min={SKY_LIMITS.orbitDays[0]} max={SKY_LIMITS.orbitDays[1]} step={0.5}
          hint={`Days of ${props.parentName} it takes to circle ${props.parentName} once`}
          onChange={(v) => props.onChange({ ...b, orbitDays: v }, 'sky-orbit')}
        />
      ) : (
        <NumberField
          label="Year length" unit="days" value={b.sky.yearDays} min={SKY_LIMITS.yearDays[0]} max={SKY_LIMITS.yearDays[1]}
          hint="Days in one year. A long year makes long seasons, which are hard on land away from the equator; the more tilt, the more so" onChange={(v) => set({ yearDays: v }, 'year')}
        />
      )}
      <Slider
        label="Axial tilt" value={b.sky.tiltDeg} min={0} max={90} step={1} format={(v) => Math.round(v) + '°'}
        hint="More tilt means stronger seasons and milder poles. Past 60° the poles get as much of the year’s sun as the equator, and near 90° they are the warm end" onChange={(v) => set({ tiltDeg: v }, 'tilt')}
      />
      {!moon && (
        <Slider
          label="Sunlight" value={b.sky.sun} min={0.25} max={4} step={0.05} format={(v) => '×' + v.toFixed(2)}
          hint="How much light reaches it: a brighter or nearer sun warms the whole world" onChange={(v) => set({ sun: v }, 'sun')}
        />
      )}
      {moon && <p className="help">A moon shares the year and the sunlight of {props.parentName}. Change them on {props.parentName}.</p>}

      <dl className="skycard" aria-label="Sky and calendar card">
        <div>
          <dt>Day</dt>
          <dd>{hours(f.dayHours)}</dd>
        </div>
        <div>
          <dt>Year</dt>
          <dd>
            {days(f.yearDays)} <span className="quiet">({hours(f.yearHours)})</span>
          </dd>
        </div>
        <div>
          <dt>Months</dt>
          <dd>
            {f.months > 0 ? (
              <>
                {f.months} of about {days(f.monthDays)}, counted by {f.moons[0].name}
              </>
            ) : f.kind === 'planet' ? (
              <>
                None: there is no moon to count them by.{' '}
                <button type="button" className="link" onClick={props.onUniverse}>
                  Add a moon in the Universe list
                </button>
              </>
            ) : (
              <>None: {f.kind === 'moon' ? 'a moon' : 'a plane'} has no moon to count them by.</>
            )}
          </dd>
        </div>
        <div>
          <dt>Seasons</dt>
          <dd>
            {f.seasons}
            {f.seasonDays > 0 && <>, about {days(f.seasonDays)} each</>}
          </dd>
        </div>
        {f.moons.length > 0 && (
          <div>
            <dt>Moons</dt>
            <dd>{f.moons.map((m) => `${m.name} (${days(m.orbitDays)})`).join(', ')}</dd>
          </div>
        )}
        <div>
          <dt>Sky</dt>
          <dd>{f.sky}</dd>
        </div>
        <div>
          <dt>Climate</dt>
          <dd>
            {warm === 0 ? 'The sunlight neither warms nor cools it' : `The sunlight ${warm > 0 ? 'warms' : 'cools'} it by about ${Math.abs(warm)} °C`}
            {b.sky.tiltDeg >= 80
              ? ', and on its side like this the poles are warmer than the equator.'
              : b.sky.tiltDeg > 60
                ? ', and so steep a tilt warms the poles and cools the equator.'
                : b.tilt >= 0.6
                  ? ', and the tilt keeps the poles mild.'
                  : b.tilt <= 0.15
                    ? ', and with so little tilt the poles stay bitter.'
                    : '.'}
            {climate.dry > 0.02 && ' The long days dry the inland.'}
            {climate.bands > 7 && ' The fast spin makes many narrow belts of rain.'}
            {climate.bands < 5 && climate.dry <= 0.02 && ' The slow spin makes few, broad belts of rain.'}
            {climate.harsh > 0.02 && ' The long seasons are hard on land away from the equator.'}
            {climate.harsh < -0.02 && ' The short seasons are easy on land away from the equator.'}
          </dd>
        </div>
      </dl>
    </Section>
  );
}
