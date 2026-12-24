// The four screens in the hero of the home page. Only that page loads them.
import { addFilms } from '../film.ts';
import { discordFilm } from './discord.ts';
import { liveFilm } from './live.ts';
import { slackFilm } from './slack.ts';
import { teamsFilm } from './teams.ts';

addFilms({ live: liveFilm, slack: slackFilm, teams: teamsFilm, discord: discordFilm });
