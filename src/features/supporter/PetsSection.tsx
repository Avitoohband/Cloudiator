'use client';

// 2.0.7: the Supporter shop's cats and owl ($3.99 each) and the 30 coats ($1.99 each, five per pet) on Pets, after the camp dog and the
// deer. A coat is sold only to a player who owns its pet (Avi, 17 December): otherwise its card says "Needs the …" and Buy is off, and the
// server answers `pet-needed` if asked anyway. Each card reads its price from the catalog; a catalog without them (an older server) shows none.
import { isPetCoatSku, PET_COATS, PET_IDS, PET_NAMES } from '@domain/pets';
import { SHOP_PETS } from '../character/look-catalog';
import { PetArt } from '../shops/ShopArt';
import { PaidItemCard, type SectionProps } from './PaidItemCard';
import { SUPPORTER_TEXT as TEXT, needsPet } from './supporter-text';
import styles from './supporter.module.css';

export function PetsSection(props: Omit<SectionProps, 'onTry'>) {
  const { shop, owner } = props;
  const owned = owner.looks?.owned ?? [];
  const pets = SHOP_PETS.flatMap(sku => { const item = shop.catalog.find(entry => entry.sku === sku); return item ? [{ sku, item }] : []; });
  const coats = PET_IDS.map(pet => ({ pet, items: Object.keys(PET_COATS[pet]).flatMap(coat => {
    const sku = `coat:${pet}:${coat}`, item = shop.catalog.find(entry => entry.sku === sku);
    return item && isPetCoatSku(sku) ? [{ coat, item }] : [];
  }) })).filter(group => group.items.length > 0);
  return <>
    {pets.length > 0 && <div className={styles.cards}>
      {pets.map(({ sku, item }) => <PaidItemCard key={sku} item={item} section={props} icon={<PetArt pet={sku} />}
        detail={<p>{sku === 'owl' ? TEXT.owlLine : TEXT.petLine}</p>} />)}
    </div>}
    {coats.length > 0 && <section className={styles.group} aria-label={TEXT.coatsHeading} data-pet-coats="">
      <h2>{TEXT.coatsHeading}</h2>
      <p className={styles.lead}>{TEXT.coatsLead}</p>
      {coats.map(({ pet, items }) => <section key={pet} className={styles.group} aria-label={`${PET_NAMES[pet]} coats`} data-coats-of={pet}>
        <h3>{PET_NAMES[pet]}</h3>
        <div className={styles.coatRow}>
          {items.map(({ coat, item }) => <PaidItemCard key={coat} item={item} section={props} compact icon={<PetArt pet={pet} coat={coat} scale={1} />}
            needs={owned.includes(pet) ? undefined : needsPet(pet)} />)}
        </div>
      </section>)}
    </section>}
  </>;
}
