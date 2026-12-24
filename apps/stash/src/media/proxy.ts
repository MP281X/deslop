import {Config} from 'effect'

// When set, every read of a source exits through this proxy, so sites never see the server's address; `{session}` keeps one exit address per request.
export const sourceProxy = Config.option(Config.Redacted('STASH_PROXY'))
