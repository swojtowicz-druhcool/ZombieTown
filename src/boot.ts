// Entry point: in the Android app, copy saved progress back into localStorage before the game
// modules read it (some read their settings as they load), then start the game.
import { restoreSaves } from './native';

void restoreSaves().then(() => import('./main'));
