// The name the player last used, remembered in this browser so they do not retype it for
// every game. Who the player is lives in a session cookie the server owns; nothing here
// identifies them.
const PLAYER_NAME_KEY = 'impostor_player_name';

export class PlayerSession {
  static savePlayerName(name: string): void {
    if (typeof window === 'undefined') return;

    try {
      localStorage.setItem(PLAYER_NAME_KEY, name.trim());
    } catch (error) {
      console.warn('[PlayerSession] Could not save player name:', error);
    }
  }

  static getLastPlayerName(): string | null {
    if (typeof window === 'undefined') return null;

    try {
      return localStorage.getItem(PLAYER_NAME_KEY);
    } catch (error) {
      console.warn('[PlayerSession] Could not get player name:', error);
      return null;
    }
  }
}
