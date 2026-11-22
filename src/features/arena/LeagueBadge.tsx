// A league's badge from the UI icon atlas (2.0, the approved balance mockup: "Six leagues wherever leagues show: buttons with a badge"):
// Bronze, Silver and Gold coins, Platinum's pale silver-cyan coin, Diamond's light-blue gem and Champion's bowl, drawn at the atlas's own
// 16 px (a smaller size blurs the pixels), with a small gap before the name. Decorative: the league's name always follows it as text.
import type { LeagueId } from '@contracts/commands';
import { AtlasIcon, hasAtlasFrame } from '../shops/ShopArt';
import styles from './LeagueBadge.module.css';

export function LeagueBadge({ league }: { league: LeagueId }) {
  return hasAtlasFrame(league) ? <AtlasIcon frame={league} size={16} className={styles.badge} data={{ 'data-league-badge': league }} /> : null;
}
