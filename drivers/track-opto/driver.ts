import { Driver } from 'homey';
import NgenicTunesClient = require('../../lib/NgenicTunesClient');
import type { NodeData, PairingDevice } from '../../lib/devices';

class MyTrackOptoDriver extends Driver {

  async onInit() {
    this.log('Track Opto driver has been initialized');
  }

  async onPairListDevices() {
    const res: PairingDevice<NodeData>[] = [];

    try {
      const response = await NgenicTunesClient.getTunes();
      for (let i = 0; i < response.length; i++) {
        const tune = await NgenicTunesClient.getTune(response[i].tuneUuid);

        for (let j = 0; j < tune.gateway.children.length; j++) {
          if (tune.gateway.children[j].type === NgenicTunesClient.NODE_TYPE_SENSOR &&
              tune.gateway.children[j].device.type === NgenicTunesClient.DEVICE_TYPE_TRACK_OPTO) {
            res.push({
              name: tune.name,
              data: {
                id: tune.gateway.children[j].uuid,
                tuneId: tune.uuid,
              }
            });
          }
        }
      }
    } catch (error) {
      this.error('Error:', error);
      throw error;
    }

    return res;
  }
}

export = MyTrackOptoDriver;
