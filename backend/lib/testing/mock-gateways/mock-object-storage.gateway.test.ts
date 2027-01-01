import { MockObjectStorageGateway } from './mock-object-storage.gateway';

describe('MockObjectStorageGateway', () => {
  test('reads an object that was never written as null', async () => {
    expect(await new MockObjectStorageGateway().readObject('dataflow-failures', 'a.jsonl')).toBe(
      null,
    );
  });

  test('reads back the content written to an object in the same container', async () => {
    const gateway = new MockObjectStorageGateway();

    await gateway.writeObject('dataflow-failures', 'a.jsonl', '{"messageId":"m1"}\n');

    expect(await gateway.readObject('dataflow-failures', 'a.jsonl')).toBe('{"messageId":"m1"}\n');
  });

  test('keeps objects with the same name in different containers apart', async () => {
    const gateway = new MockObjectStorageGateway();

    await gateway.writeObject('dataflow-failures', 'a.jsonl', 'failures');

    expect(await gateway.readObject('other-container', 'a.jsonl')).toBe(null);
  });

  test('replaces the content of an object written again under the same name', async () => {
    const gateway = new MockObjectStorageGateway();
    await gateway.writeObject('dataflow-failures', 'a.jsonl', 'first');

    await gateway.writeObject('dataflow-failures', 'a.jsonl', 'second');

    expect(await gateway.readObject('dataflow-failures', 'a.jsonl')).toBe('second');
  });

  test('reads back empty content as an empty string, not as missing', async () => {
    const gateway = new MockObjectStorageGateway();
    await gateway.writeObject('container', 'empty', '');

    await expect(gateway.readObject('container', 'empty')).resolves.toBe('');
  });
});
