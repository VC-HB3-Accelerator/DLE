function releaseLateClient(client) {
  if (!client || typeof client.release !== 'function') return;
  try {
    client.release();
  } catch {
    // Поздно полученный клиент всё равно не должен влиять на уже отправленный ответ.
  }
}

function connectWithTimeout(pool, timeoutMs = 30000) {
  let settled = false;
  let timeoutHandle;

  const connection = Promise.resolve()
    .then(() => pool.connect())
    .then((client) => {
      if (settled) {
        releaseLateClient(client);
        return null;
      }
      settled = true;
      clearTimeout(timeoutHandle);
      return client;
    })
    .catch((error) => {
      if (settled) return null;
      settled = true;
      clearTimeout(timeoutHandle);
      throw error;
    });

  const timeout = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('timeout exceeded when trying to connect'));
    }, timeoutMs);
  });

  return Promise.race([connection, timeout]);
}

module.exports = {
  connectWithTimeout,
};
