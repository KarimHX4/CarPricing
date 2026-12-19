// La version en ligne n'embarque pas Claude (option payante) : utilise la version locale pour ça.
export default class Anthropic {
  constructor() { throw new Error('Claude n’est disponible que dans la version locale de CarPricing.'); }
}
