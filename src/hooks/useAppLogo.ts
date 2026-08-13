import { useAppSetting } from './useFirestore';
import { LOGO_KEY } from '../config/constants';
import defaultLogo from '../assets/company_logo.png';

/**
 * Retourne le logo de l'entreprise configuré dans les paramètres (base64).
 * Retourne le logo officiel Echos De Chez Moi par défaut si aucun n'est personnalisé.
 */
export function useAppLogo(): string {
  const logoValue = useAppSetting(LOGO_KEY);
  return logoValue || defaultLogo;
}
