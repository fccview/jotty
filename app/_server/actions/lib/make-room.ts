export const makeRoom = <T>(crowd: Map<string, T>, isGone: (guest: T) => boolean, seats: number): void => {
  crowd.forEach((guest, name) => {
    if (isGone(guest)) crowd.delete(name);
  });

  while (crowd.size >= seats) crowd.delete(crowd.keys().next().value!);
};
