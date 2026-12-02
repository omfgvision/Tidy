/*
 * Tidy's progress voice.
 * Short, changing lines for the working screen and the browser tab title.
 * line(kind, {nearly, last}) never returns the same line twice in a row.
 * finished(failedOnly) is used for the tab title once everything is done.
 */
(function(){
  const POOLS = {
    video: [
      'Decoding your video','Counting every frame','Squeezing your video down','Teaching your video a new trick',
      'Sorting the frames into order','Your video is in good hands','Rewrapping the frames','Chewing through the footage',
      'Checking every single frame','Lining up the audio and picture','Moving frames around','Giving your video a once over',
      'Packing the video neatly','Still working through your video','Sweeping up stray pixels','Keeping the picture and sound in step'
    ],
    audio: [
      'Listening to your audio','Untangling the sound waves','Tuning things up','Turning up the patience',
      'Mixing it down','Smoothing out the sound','Counting the samples','Packing the sound neatly',
      'Checking the volume of everything','Sorting out the bass and treble','Your audio is in good hands','Straightening out the waves',
      'Giving your audio a once over','Keeping it in tune'
    ],
    image: [
      'Looking at every pixel','Tidying up the pixels','Shrinking the pixels','Smoothing out the details',
      'Giving your image a new look','Counting the colours','Sweeping up stray pixels','Your image is in good hands',
      'Checking the edges','Mixing the colours just right','Moving pixels around','Taking a close look',
      'Packing the picture neatly','Straightening things out'
    ],
    document: [
      'Reading through your document','Turning the pages','Tidying up the text','Sorting out the formatting',
      'Checking every page','Lining up the paragraphs','Your document is in good hands','Counting the words',
      'Finding the right fonts','Straightening the margins','Looking through the pages','Packing the pages neatly',
      'Reading between the lines','Sorting the text into place'
    ],
    other: [
      'Working on it','Hold on a minute','Decoding it','Doing the heavy lifting',
      'Give me a second','Crunching the bits','Sorting out the details','Bear with me',
      'Still on it','Tidying things up','Moving things around','Having a good look at your file',
      'This might take a moment','Doing some sums','Making a few changes','One moment please'
    ]
  };
  const GENERIC = [
    'Hold on a minute','Give me a second','Still on it','Bear with me','Working on it','Nearly there, I think',
    'Decoding it','Doing the heavy lifting','Just a moment','Making a few changes'
  ];
  const NEARLY = [
    'Nearly finished with your {thing}','Should be done soon','Just a few more seconds','Almost done with your {thing}',
    'Putting the finishing touches on your {thing}','Last bit now','Nearly there','Your {thing} is almost ready',
    'Wrapping up your {thing}','Not long now'
  ];
  const THING = {video:'video', audio:'audio file', image:'image', document:'document', other:'file'};
  const DONE = [
    'Done, your file is ready','All finished','Your file is ready','Finished, come and take a look',
    'Ready when you are','That is done now','Your file is waiting'
  ];
  const FAILED = [
    'Something went wrong','That did not work','Tidy hit a problem','Come back, something needs a look'
  ];

  function pick(list, last){
    const options = list.length > 1 ? list.filter(item => item !== last) : list;
    return options[Math.floor(Math.random() * options.length)];
  }

  window.TidyVoice = Object.freeze({
    line(kind, opts){
      const options = opts || {};
      const key = POOLS[kind] ? kind : 'other';
      if(options.nearly){
        const nearlyLine = pick(NEARLY.map(text => text.replace('{thing}', THING[key])), options.last);
        return nearlyLine;
      }
      // Mostly lines for the file type, with the odd general one mixed in.
      const list = Math.random() < 0.25 ? GENERIC : POOLS[key];
      return pick(list, options.last);
    },
    finished(failedOnly){
      return pick(failedOnly ? FAILED : DONE);
    },
    count(){
      return Object.values(POOLS).reduce((sum, list) => sum + list.length, 0) + GENERIC.length + NEARLY.length + DONE.length + FAILED.length;
    }
  });
})();

