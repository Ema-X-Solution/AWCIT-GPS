import { parsePublishedPorts } from '../src/config/api.config';

/**
 * Which device ports a deployment declares as published.
 *
 * The value decides whether a protocol can be activated at all, so the parsing rules are worth their
 * own test: an empty value - including one an operator set to nothing on purpose - has to mean "no
 * port is published", not "fall back to the default". A parser that turned an empty string into
 * `[NaN]`, or a caller that treated "no ports" as "not configured, so allow", is how a deployment that
 * publishes nothing would start accepting activations for ports nobody opened.
 */
describe('published device ports', () => {
  it('reads a plain list', () => {
    expect(parsePublishedPorts('5027,5023')).toEqual([5027, 5023]);
  });

  it('ignores spacing', () => {
    expect(parsePublishedPorts(' 5027 , 5023 ')).toEqual([5027, 5023]);
  });

  it('treats an empty value as nothing published', () => {
    expect(parsePublishedPorts('')).toEqual([]);
    expect(parsePublishedPorts('   ')).toEqual([]);
    expect(parsePublishedPorts(undefined)).toEqual([]);
  });

  it('drops entries that are not a port instead of keeping a broken one', () => {
    expect(parsePublishedPorts('5027,,abc,0,-1,5023')).toEqual([5027, 5023]);
  });

  it('keeps one port when the deployment publishes one', () => {
    expect(parsePublishedPorts('5027')).toEqual([5027]);
  });
});
