import { RsLogo, RsMark } from './RsIcons';

/**
 * v3.0: the RiftSense emblem is the vector mark of the client design (purple tile + bolt "R"),
 * so it is sharp at every size and needs no runtime clean-up of logo.png.
 */
export function RsEmblem({ size = 24 }: { size?: number }) {
  return (
    <span role="img" aria-label="RiftSense">
      <RsMark size={size} />
    </span>
  );
}

export function RiftSenseLogo({ size = 26 }: { size?: number }) {
  return <RsLogo size={size} />;
}

export default RsEmblem;
