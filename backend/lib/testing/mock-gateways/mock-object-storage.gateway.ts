import { ObjectStorageGateway } from '../../use-cases/gateways.types';

export class MockObjectStorageGateway implements ObjectStorageGateway {
  private readonly objects = new Map<string, string>();

  async readObject(containerName: string, objectName: string): Promise<string | null> {
    return this.objects.get(`${containerName}/${objectName}`) ?? null;
  }

  async writeObject(containerName: string, objectName: string, content: string): Promise<void> {
    this.objects.set(`${containerName}/${objectName}`, content);
  }
}
