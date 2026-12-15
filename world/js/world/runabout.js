/**
 * The Runabout: the visitor's default car.
 *
 * The loader itself now lives in rig.js, which takes any vehicle pack that follows
 * dev/contracts/GARAGE-NODES.md. This file only names the hero pack and its two assets,
 * so vehicle.js and anything else that asked for the Runabout keeps working unchanged.
 * The garage (garage.js) holds the catalogue of everything else that can be driven.
 */
import { loadRig } from './rig.js'

export const PACK_URL = '../assets/models/world/hero.glb'
export const CAR = 'Runabout'
export const DRIVER = 'Driver'

/**
 * @param {object} ctx
 * @param {{ rideHeight: number }} options the physics body's height above the ground at rest
 * @returns {Promise<object>} the rig; rejects when the pack cannot be loaded
 */
export function loadRunabout(ctx, { rideHeight }) {
  return loadRig(ctx, { rideHeight, pack: PACK_URL, car: CAR, label: 'hero', driver: DRIVER })
}
