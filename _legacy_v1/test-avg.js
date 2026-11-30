function _smoothArray(arr, windowSize) {
  const result = new Float32Array(arr.length)
  let sum = 0
  let count = 0
  
  // Compute initial window [0, windowSize)
  for (let i = 0; i < windowSize && i < arr.length; i++) {
    sum += arr[i]
    count++
  }
  
  for (let i = 0; i < arr.length; i++) {
    result[i] = count > 0 ? sum / count : 0
    
    sum -= arr[i]
    count--
    
    if (i + windowSize < arr.length) {
      sum += arr[i + windowSize]
      count++
    }
  }
  return result
}

const arr = [0, 0, 0, 10, 10, 10, 0, 0, 0];
const smoothed = _smoothArray(arr, 3);
console.log(smoothed);
