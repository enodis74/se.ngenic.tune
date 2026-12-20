import { Driver } from 'homey';
import NgenicTunesClient = require('../../lib/NgenicTunesClient');
import type { TuneData, PairingDevice } from '../../lib/devices';

class MyTuneDriver extends Driver {

  async onInit() {
    this.log('Tune driver has been initialized');
  }

  async onPairListDevices() {
    const res: PairingDevice<TuneData>[] = [];

    try {
      const response = await NgenicTunesClient.getTunes();
      for (let i = 0; i < response.length; i++) {
        res.push({
          name: response[i].tuneName,
          data: {
            id: response[i].tuneUuid,
            controllerId: await NgenicTunesClient.getControllerUuid(response[i].tuneUuid),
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

export = MyTuneDriver;
