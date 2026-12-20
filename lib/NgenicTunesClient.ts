import { isNoContent } from './ngenic';
import type {
    ControlSettings, Measurement, NodeMeasurement, NodeStatus, NoContentError, Room, Tune, TuneSummary,
} from './ngenic';

type AccessToken = string | null | undefined;
type MeasurementQuery = { type: string; from?: string; to?: string };

const fetchPromise = import('node-fetch').then(mod => mod.default);
const RATE_LIMIT_ERROR = 'Too many requests. Please try again later.';

class NgenicTunesClient {

    static API_URL = 'https://app.ngenic.se/api/v3/tunes';
    static ACCESS_TOKEN: AccessToken = '';

    static NODE_TYPE_SENSOR = 0;
    static NODE_TYPE_CONTROLLER = 1;
    static NODE_TYPE_GATEWAY = 2;
    static NODE_TYPE_GATEWAY_INTERNAL = 3;

    static DEVICE_TYPE_SENSOR_0 = 0;
    static DEVICE_TYPE_SENSOR_4 = 4;
    static DEVICE_TYPE_CONTROLLER_1 = 1;
    static DEVICE_TYPE_CONTROLLER_5 = 5;
    static DEVICE_TYPE_CONTROLLER_8 = 8;
    static DEVICE_TYPE_GATEWAY_2 = 2;
    static DEVICE_TYPE_GATEWAY_6 = 6;
    static DEVICE_TYPE_GATEWAY_10 = 10;
    static DEVICE_TYPE_GATEWAY_12 = 12;
    static DEVICE_TYPE_TRACK_OPTO = 9;
    static DEVICE_TYPE_TRACK_HAN = 11;

    static HTTP_ERROR_NO_CONTENT = 204;
    static HTTP_ERROR_BAD_REQUEST = 400;
    static HTTP_ERROR_UNAUTHORIZED = 401;
    static HTTP_ERROR_FORBIDDEN = 403;
    static HTTP_ERROR_NOT_FOUND = 404;
    static HTTP_ERROR_TOO_MANY_REQUESTS = 429;
    private static cooldownUntil = 0;

    static isRateLimited() {
        return Date.now() < this.cooldownUntil;
    }

    private static observeRateLimit(status: number, headers: Pick<Headers, 'get'>) {
        const limited = status === this.HTTP_ERROR_TOO_MANY_REQUESTS;
        if (!limited && headers.get('x-ratelimit-remaining') !== '0') return;

        // Ngenic also sends Retry-After on successful responses.
        const now = Date.now();
        const retry = limited ? headers.get('retry-after') : null;
        let until = retry && /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry ?? '');
        if (!Number.isFinite(until)) until = Date.parse(headers.get('x-ratelimit-reset') ?? '');
        if (!Number.isFinite(until)) {
            if (!limited) return;
            until = now + 60_000;
        }
        this.cooldownUntil = Math.max(this.cooldownUntil, until);
    }

    static setAccessToken(accessToken: AccessToken) {
        NgenicTunesClient.ACCESS_TOKEN = accessToken;
    }

    // Method to send an HTTP request with a JSON body
    static async sendHttpRequest<T>(
        url: string, method: 'GET' | 'PUT', accessToken: AccessToken,
        data: Room[] | Partial<ControlSettings> | null = null, params: Record<string, string> = {},
    ): Promise<T> {
        if (NgenicTunesClient.isRateLimited()) throw new Error(RATE_LIMIT_ERROR);
        const fetch = await fetchPromise;

        // Construct query string from params object
        const queryString = new URLSearchParams(params).toString();
        const fullUrl = queryString ? `${url}?${queryString}` : url;

        try {
            const options = {
                method,
                headers: {
                    'Authorization': 'Bearer ' + accessToken,
                    'Content-Type': 'application/json'
                },
                ...(data !== null && { body: JSON.stringify(data) }),
            };

            const response = await fetch(fullUrl, options);
            NgenicTunesClient.observeRateLimit(response.status, response.headers);

            // Check if the response status is successful (status code 200–299)
            if (!response.ok) {
                let errorText = '';

                if (response.status === NgenicTunesClient.HTTP_ERROR_UNAUTHORIZED)
                    errorText = 'Unauthorized request. Please check your access token.';
                else if (response.status === NgenicTunesClient.HTTP_ERROR_TOO_MANY_REQUESTS)
                    errorText = RATE_LIMIT_ERROR;
                else
                    errorText = 'HTTP error! Status: ' + response.status;

                throw new Error(errorText);
            }
            // Callers must explicitly handle missing data instead of parsing an empty body.
            if (response.status === NgenicTunesClient.HTTP_ERROR_NO_CONTENT) {
                const error: NoContentError = Object.assign(
                    new Error(`${method} ${fullUrl}: HTTP 204 No Content`),
                    { code: 'NGENIC_NO_CONTENT' as const, status: response.status },
                );
                throw error;
            }

            const body = await response.text();
            try {
                return JSON.parse(body);
            } catch {
                // JSON.parse errors can quote response data. Log metadata only.
                throw new Error(
                    `${method} ${fullUrl}: HTTP ${response.status}, ` +
                    `${Buffer.byteLength(body, 'utf8')} bytes: Invalid JSON response ` +
                    `(Content-Type: ${response.headers.get('content-type') || 'unknown'})`
                );
            }
        } catch (error) {
            // Missing data is handled and logged by the caller.
            if (!isNoContent(error)) {
                console.error('Error:', error);
            }
            throw error;
        }
    }

    static async getTunes() {
        return await NgenicTunesClient.sendHttpRequest<TuneSummary[]>(NgenicTunesClient.API_URL, 'GET', NgenicTunesClient.ACCESS_TOKEN);
    }

    static async getTune(tuneId: string) {
        return await NgenicTunesClient.sendHttpRequest<Tune>(NgenicTunesClient.API_URL + '/' + tuneId, 'GET', NgenicTunesClient.ACCESS_TOKEN);
    }

    static async getControllerUuid(tuneId: string) {
        const tune = await NgenicTunesClient.getTune(tuneId);

        for (let i = 0; i < tune.gateway.children.length; i++) {
            if (tune.gateway.children[i].type === NgenicTunesClient.NODE_TYPE_CONTROLLER) {
                return tune.gateway.children[i].uuid;
            }
        }
    }

    static async getControlSettings(tuneId: string) {
        const url = NgenicTunesClient.API_URL + '/' + tuneId + '/controlsettings';
        return await NgenicTunesClient.sendHttpRequest<ControlSettings>(url, 'GET', NgenicTunesClient.ACCESS_TOKEN);
    }

    static async setControlSettings(tuneId: string, controlSettings: Partial<ControlSettings>) {
        const url = NgenicTunesClient.API_URL + '/' + tuneId + '/controlsettings';
        await NgenicTunesClient.sendHttpRequest(url, 'PUT', NgenicTunesClient.ACCESS_TOKEN, controlSettings);
    }

    static async getNodeMeasurementLatest(tuneId: string, nodeId: string | undefined, measurementType: MeasurementQuery) {
        const url = NgenicTunesClient.API_URL + '/' + tuneId + '/measurements/' + nodeId + '/latest';
        return await NgenicTunesClient.sendHttpRequest<Measurement | null>(url, 'GET', NgenicTunesClient.ACCESS_TOKEN, null, measurementType);
    }

    static async getLatestMeasurements(tuneId: string, type: string) {
        const url = NgenicTunesClient.API_URL + '/' + tuneId + '/measurements/latest';
        return NgenicTunesClient.sendHttpRequest<NodeMeasurement[]>(url, 'GET', NgenicTunesClient.ACCESS_TOKEN, null, { type });
    }

    static async getNodeMeasurement(tuneId: string, nodeId: string, measurementType: MeasurementQuery) {
        const url = NgenicTunesClient.API_URL + '/' + tuneId + '/measurements/' + nodeId;
        return await NgenicTunesClient.sendHttpRequest<Measurement[] | null>(url, 'GET', NgenicTunesClient.ACCESS_TOKEN, null, measurementType);
    }

    static async getTypeOfMeasurement(tuneId: string, nodeId: string) {
        const url = NgenicTunesClient.API_URL + '/' + tuneId + '/measurements/' + nodeId + '/types';
        return await NgenicTunesClient.sendHttpRequest<string[]>(url, 'GET', NgenicTunesClient.ACCESS_TOKEN);
    }

    static async getRooms(tuneId: string) {
        const url = NgenicTunesClient.API_URL + '/' + tuneId + '/rooms';
        return await NgenicTunesClient.sendHttpRequest<Room[]>(url, 'GET', NgenicTunesClient.ACCESS_TOKEN);
    }

    static async setRooms(tuneId: string, rooms: Room[]) {
        const url = NgenicTunesClient.API_URL + '/' + tuneId + '/rooms';
        await NgenicTunesClient.sendHttpRequest(url, 'PUT', NgenicTunesClient.ACCESS_TOKEN, rooms);
    }

    // Tune has one house target. Always fetch fresh rooms and write all of them.
    static async setTargetTemperature(tuneId: string, targetTemperature: number) {
        const rooms = await NgenicTunesClient.getRooms(tuneId);

        for (let i = 0; i < rooms.length; i++) {
            rooms[i].targetTemperature = targetTemperature;
        }

        await NgenicTunesClient.setRooms(tuneId, rooms);
    }

    static async setActiveControl(tuneId: string, nodeId: string, activeControl: boolean) {
        const rooms = await NgenicTunesClient.getRooms(tuneId);
        if (!rooms.some(room => room.nodeUuid === nodeId)) throw new Error('No room with node ID found');
        let numOfActiveControls = 0;

        for (let i = 0; i < rooms.length; i++) {
            if (rooms[i].activeControl === true) {
                numOfActiveControls++;
            }

            if (rooms[i].nodeUuid === nodeId) {
                if (rooms[i].activeControl === true && activeControl === false) {
                    numOfActiveControls--;
                }

                rooms[i].activeControl = activeControl;
            }
        }

        if (numOfActiveControls > 0) {
            await NgenicTunesClient.setRooms(tuneId, rooms);
        } else {
            throw new Error('At least one room must have active control');
        }
    }

    static async getNodeControlValue(tuneId: string, nodeId: string | undefined) {
        return await NgenicTunesClient.getNodeMeasurementLatest(tuneId, nodeId, {type: 'control_value_C'});
    }

    static async getNodeProcessValue(tuneId: string, nodeId: string | undefined) {
        return await NgenicTunesClient.getNodeMeasurementLatest(tuneId, nodeId, {type: 'process_value_C'});
    }

    static async getNodeSetpoint(tuneId: string, nodeId: string | undefined) {
        return await NgenicTunesClient.getNodeMeasurementLatest(tuneId, nodeId, {type: 'setpoint_value_C'});
    }

    static async getNodePower(tuneId: string, nodeId: string) {
        return await NgenicTunesClient.getNodeMeasurementLatest(tuneId, nodeId, {type: 'power_kW'});
    }

    static async getNodeProducedPower(tuneId: string, nodeId: string) {
        return await NgenicTunesClient.getNodeMeasurementLatest(tuneId, nodeId, {type: 'produced_power_kW'});
    }

    static async getNodeCurrentL1(tuneId: string, nodeId: string) {
        return await NgenicTunesClient.getNodeMeasurementLatest(tuneId, nodeId, {type: 'L1_current_A'});
    }

    static async getNodeCurrentL2(tuneId: string, nodeId: string) {
        return await NgenicTunesClient.getNodeMeasurementLatest(tuneId, nodeId, {type: 'L2_current_A'});
    }

    static async getNodeCurrentL3(tuneId: string, nodeId: string) {
        return await NgenicTunesClient.getNodeMeasurementLatest(tuneId, nodeId, {type: 'L3_current_A'});
    }

    static async getNodeImportedEnergy(tuneId: string, nodeId: string, startTime: string | null, endTime: string) {
        return await NgenicTunesClient.getNodeMeasurement(tuneId, nodeId, {from: String(startTime), to: endTime, type: 'energy_kWH'});
    }

    static async getNodeExportedEnergy(tuneId: string, nodeId: string, startTime: string | null, endTime: string) {
        return await NgenicTunesClient.getNodeMeasurement(tuneId, nodeId, {from: String(startTime), to: endTime, type: 'produced_energy_kWH'});
    }

    static async getNodeStatuses(tuneId: string) {
        const url = NgenicTunesClient.API_URL + '/' + tuneId + '/nodestatus';
        return NgenicTunesClient.sendHttpRequest<NodeStatus[]>(url, 'GET', NgenicTunesClient.ACCESS_TOKEN);
    }

    static async getNodeStatus(tuneId: string, nodeId: string | undefined) {
        const statuses = await NgenicTunesClient.getNodeStatuses(tuneId);
        return statuses.find(status => status.nodeUuid === nodeId);
    }

    static async getNodeBatteryStatus(tuneId: string, nodeId: string) {
        const nodeStatus = await NgenicTunesClient.getNodeStatus(tuneId, nodeId);

        if (nodeStatus !== undefined) {
            return {battery: nodeStatus.battery, maxBattery: nodeStatus.maxBattery};
        }
    }

    static async getNodeRadioStatus(tuneId: string, nodeId: string) {
        const nodeStatus = await NgenicTunesClient.getNodeStatus(tuneId, nodeId);

        if (nodeStatus !== undefined) {
            return {radioStatus: nodeStatus.radioStatus, maxRadioStatus: nodeStatus.maxRadioStatus};
        }
    }
}

export = NgenicTunesClient;
