import { Driver } from 'homey';
import NgenicTunesClient = require('../../lib/NgenicTunesClient');
import type { NodeData, PairingDevice } from '../../lib/devices';

class MySensorDriver extends Driver {

  async onInit() {
    this.log('Sensor driver has been initialized');
  }

  async onPairListDevices() {
    const res: PairingDevice<NodeData>[] = [];

    try {
      const response = await NgenicTunesClient.getTunes();
      for (let i = 0; i < response.length; i++) {
        const tune = await NgenicTunesClient.getTune(response[i].tuneUuid);

        for (let j = 0; j < tune.rooms.length; j++) {
          res.push({
            name: tune.rooms[j].name,
            data: {
              id: tune.rooms[j].nodeUuid,
              tuneId: tune.uuid,
            }
          });
        }
      }
    } catch (error) {
      this.error('Error:', error);
      throw error;
    }

    return res;
  }
}

export = MySensorDriver;
