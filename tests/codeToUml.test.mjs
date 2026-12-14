import test from 'node:test';
import assert from 'node:assert/strict';
import { convertCodeToUml } from '../src/lib/codeToUml.ts';

test('Java diagrams separate member ownership, collections and method dependencies', () => {
  const diagram = convertCodeToUml('interface Store {} class Product {} class Receipt {} class Audit {} abstract class Base {} class Cart extends Base implements Store { private List<Product> items = new ArrayList<>(); private Audit audit = new Audit(); public Receipt checkout() { if (true) { String ignored = "}"; } return null; } }');
  for (const text of ['Base <|-- Cart', 'Store <|.. Cart', 'Cart --> "0..*" Product : items',
    'Cart *-- Audit : audit', 'Cart ..> Receipt', '+ checkout() : Receipt']) assert.ok(diagram.includes(text), text);
  assert.doesNotMatch(diagram, /ignored|Cart \.\.> Product/);
});

test('C++ recognizes access sections, ownership and pure virtual methods', () => {
  const diagram = convertCodeToUml('class Device { public: virtual void run() = 0; }; struct Sensor {}; class Robot : public Device { std::unique_ptr<Sensor> sensor; public: void run() override { if (sensor) {} } };', 'cpp');
  for (const text of ['abstract class Device', 'Device <|-- Robot', 'Robot *-- Sensor : sensor', '- sensor', '+ run() : void']) assert.ok(diagram.includes(text), text);
});

test('Python resolves annotated injection and inline creation, stops on dedent', () => {
  const diagram = convertCodeToUml([
    'class Driver: pass', 'class Car: pass', 'class Fleet:',
    '    def __init__(self, drivers: list[Driver]):',
    '        self.staff = drivers', '        self.car = Car()', 'def unrelated(): pass',
  ].join('\n'), 'python');
  assert.match(diagram, /Fleet --> "0\.\.\*" Driver : staff/);
  assert.match(diagram, /Fleet \*-- Car : car/);
  assert.doesNotMatch(diagram, /unrelated/);
});

test('empty source and comments do not invent classes or inject directives', () => {
  const result = convertCodeToUml('/* class Fake {} */', 'java', 'Example\n!include foo');
  assert.doesNotMatch(result, /SystemController|Fake|!include/);
});

test('parking lot starter diagrams preserve the vehicle association in all languages', async () => {
  const { LLD_PROBLEMS } = await import('../src/lib/lldData.ts');
  const parking = LLD_PROBLEMS.find(problem => problem.title.includes('Parking Lot'));
  for (const language of ['java', 'cpp', 'python']) {
    const diagram = convertCodeToUml(parking.starterCode[language], language);
    assert.match(diagram, /ParkingSpot --> Vehicle : vehicle/);
    if (language === 'cpp') assert.ok(diagram.includes('+ ~Vehicle()'));
    if (language === 'java') assert.ok(diagram.includes('+ calculateFee(double hours) : double'));
  }
});
