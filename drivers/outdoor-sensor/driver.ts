import { Driver } from 'homey';
import NgenicTunesClient = require('../../lib/NgenicTunesClient');
import type { OutdoorData, PairingDevice } from '../../lib/devices';

class MyOutdoorSensorDriver extends Driver {

  async onInit() {
    this.log('Outdoor Sensor driver has been initialized');
  }

  async onPairListDevices() {
    const res: PairingDevice<OutdoorData>[] = [];

    try {
      const response = await NgenicTunesClient.getTunes();
      for (let i = 0; i < response.length; i++) {
        res.push({
          name: response[i].tuneName,
          data: {
            id: await NgenicTunesClient.getControllerUuid(response[i].tuneUuid),
            tuneId: response[i].tuneUuid
          }
        });
      }
    } catch (error) {
      this.error('Error:', error);
      throw error;
    }

    return res;
  }
}

export = MyOutdoorSensorDriver;
